import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const random = () => randomBytes(24).toString('base64url');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const challenge = verifier => createHash('sha256').update(verifier).digest('base64url');

// A synthetic, loopback-only OIDC provider for integration tests.
export async function startWorkspaceIdp({
  subject = 'synthetic-alex', name = 'Alex Example', email = 'alex@example.test',
  tenant = 'tenant-a', emailVerified = true, requireClientSecretPost = false,
} = {}) {
  const defaults = { subject, name, email, tenant, emailVerified };
  let identity = { ...defaults };
  const clientId = 'workspace-test-client', clientSecret = random();
  const codes = new Map();
  let issuer, fault = null, key, kid, tokenPause;
  function rotateKey() {
    key = generateKeyPairSync('rsa', { modulusLength: 2048 });
    kid = random();
  }
  rotateKey();
  const server = createServer(async (req, res) => {
    const json = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    const invalid = () => json(400, { error: 'invalid_request' });
    try {
      const url = new URL(req.url, issuer);
      if (fault === 'outage') return json(503, { error: 'temporarily_unavailable' });
      if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
        return json(200, {
          issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
          jwks_uri: issuer + '/jwks', response_types_supported: ['code'],
          subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
          code_challenge_methods_supported: ['S256'], scopes_supported: ['openid', 'profile', 'email'],
          authorization_response_iss_parameter_supported: true,
        });
      }
      if (req.method === 'GET' && url.pathname === '/jwks') {
        return json(200, { keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }] });
      }
      if (req.method === 'GET' && url.pathname === '/authorize') {
        const p = url.searchParams;
        let redirect;
        try { redirect = new URL(p.get('redirect_uri')); } catch { return invalid(); }
        if (!['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname) ||
            !['http:', 'https:'].includes(redirect.protocol) || redirect.username || redirect.password ||
            p.get('client_id') !== clientId || p.get('response_type') !== 'code' ||
            !p.get('scope')?.split(' ').includes('openid') || p.get('code_challenge_method') !== 'S256' ||
            !/^[A-Za-z0-9_-]{43}$/.test(p.get('code_challenge') || '') || !p.get('nonce') || !p.get('state')) return invalid();
        if (fault === 'declined') {
          redirect.searchParams.set('state', p.get('state'));
          redirect.searchParams.set('iss', issuer);
          redirect.searchParams.set('error', 'access_denied');
          res.writeHead(302, { location: redirect.href, 'cache-control': 'no-store' });
          return res.end();
        }
        const code = random();
        codes.set(code, { redirect: redirect.href, challenge: p.get('code_challenge'), nonce: p.get('nonce'), expires: Date.now() + 60000, identity: { ...identity } });
        redirect.searchParams.set('code', code);
        redirect.searchParams.set('state', p.get('state'));
        redirect.searchParams.set('iss', issuer);
        res.writeHead(302, { location: redirect.href, 'cache-control': 'no-store' });
        return res.end();
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 8192) return invalid();
        }
        const p = new URLSearchParams(body);
        let id = p.get('client_id'), password = p.get('client_secret');
        if (req.headers.authorization?.startsWith('Basic ')) {
          if (requireClientSecretPost) return json(401, { error: 'invalid_client' });
          const basic = Buffer.from(req.headers.authorization.slice(6), 'base64').toString();
          const separator = basic.indexOf(':');
          if (separator < 0) return invalid();
          id = decodeURIComponent(basic.slice(0, separator));
          password = decodeURIComponent(basic.slice(separator + 1));
        }
        if (id !== clientId || password !== clientSecret) return json(401, { error: 'invalid_client' });
        const entry = codes.get(p.get('code'));
        if (!entry || entry.expires < Date.now() || p.get('grant_type') !== 'authorization_code' ||
            p.get('redirect_uri') !== entry.redirect || challenge(p.get('code_verifier') || '') !== entry.challenge) {
          return json(400, { error: 'invalid_grant' });
        }
        codes.delete(p.get('code')); // Successful redemption is single-use.
        if (tokenPause) {
          const pause = tokenPause;
          tokenPause = undefined;
          pause.enter();
          await pause.wait;
        }
        const time = Math.floor(Date.now() / 1000);
        const claims = {
          iss: fault === 'issuer' ? issuer + '/wrong' : issuer,
          aud: fault === 'audience' ? 'other-client' : clientId,
          sub: entry.identity.subject, name: entry.identity.name, email: entry.identity.email,
          email_verified: entry.identity.emailVerified, tid: entry.identity.tenant, iat: time, exp: time + 300,
          nonce: fault === 'nonce' ? random() : entry.nonce,
        };
        const unsigned = encode({ alg: 'RS256', kid, typ: 'JWT' }) + '.' + encode(claims);
        const jwt = unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), key.privateKey).toString('base64url');
        return json(200, { access_token: random(), token_type: 'Bearer', expires_in: 300, id_token: jwt });
      }
      return json(404, { error: 'not_found' });
    } catch { if (!res.headersSent) json(400, { error: 'invalid_request' }); else res.end(); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  issuer = 'http://127.0.0.1:' + server.address().port;
  return {
    issuer, clientId, clientSecret, rotateKey,
    setIdentity(value) {
      identity = { ...defaults, ...value };
    },
    pauseTokenExchange() {
      if (tokenPause) throw new Error('Token exchange already paused');
      let enter, resume;
      const entered = new Promise(resolve => { enter = resolve; });
      const wait = new Promise(resolve => { resume = resolve; });
      tokenPause = { enter, wait };
      return { entered, resume };
    },
    setFault(value) {
      if (![null, 'issuer', 'audience', 'nonce', 'outage', 'declined'].includes(value)) throw Error('Unknown fixture fault');
      fault = value;
    },
    close: () => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
  };
}
