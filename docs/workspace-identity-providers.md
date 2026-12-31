# Workspace identity providers

WorkOS AuthKit is the first hosted broker candidate for Workspace. Start with GitHub, Google and Microsoft social sign-in. Continue to offer account-free Mob Local and room-scoped Workspace guest access.

| Identity | First rollout |
| --- | --- |
| GitHub | Pilot through [WorkOS Social Login](https://workos.com/docs/authkit/social-login). |
| Google | Pilot through [WorkOS Social Login](https://workos.com/docs/authkit/social-login). Evaluate Google Workspace enterprise connections separately. |
| Microsoft | Pilot through [WorkOS Social Login](https://workos.com/docs/authkit/social-login). Evaluate Microsoft Entra tenant SSO as an enterprise connection. |
| Anthropic | [Sign in with Claude](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude) offers OIDC and PKCE in beta. Evaluate a test OAuth app and the [generic broker path](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude-id-token-signatures). Public access requires [Anthropic review](https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude-setup). |
| OpenAI | [Sign in with ChatGPT for websites](https://developers.openai.com/siwc/website) offers OIDC and PKCE through a limited partner trial. Assess Workspace eligibility before offering it. The [open-source DevKit](https://github.com/openai/sign-in-with-chatgpt-devkit) covers apps running on the user’s machine. |

Social login establishes identity. Membership and role remain Mob decisions. Keep social accounts invite-only for managed workspaces unless an explicit enterprise policy authorizes provisioning. Keep model execution, plan usage and agent credentials under the participant’s control. A Workspace login grants no access to a participant’s agent.

## Broker compatibility

Mob currently supports one configured OIDC issuer per Workspace host. It verifies the callback against an exact issuer and audience, validates signatures, binds state, nonce and PKCE, and stores identity by issuer and subject. Managed team policy also uses a configured tenant claim on the ID token. Verify that provider switching within a broker gives the intended stable subject, and require proof of control before linking identities.

[WorkOS Connect](https://workos.com/docs/authkit/connect/oauth) documents organization scope on the access token. Its [ID-token reference](https://workos.com/docs/reference/workos-connect/token) lists profile and verified-email claims. Treat the tenant mapping as open until an actual staging login establishes a trusted organization binding. Validate exact discovery and callback URLs, confidential client authentication, token type and audience, organization membership, wrong-tenant denial, and expiry before choosing the adapter. Keep team SSO enforcement off during the pilot until these checks pass.

Enterprise SSO onboards a specific organization through its SAML or OIDC connection. Verify the connection and tenant before granting membership, and test a foreign tenant and a social login with the same email domain. [WorkOS SSO launch checklist](https://workos.com/docs/sso/launch-checklist)
