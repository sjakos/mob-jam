import test from 'node:test';
import { rehearseVoice } from '../voice-rehearsal.js';
import * as server from './server.js';

test('LiveKit voice stops AI on new arrival and mixes all three consenting microphones',
  {timeout:90000}, async t => {
    await server.launchServer(t);
    await rehearseVoice(t,server);
  });
