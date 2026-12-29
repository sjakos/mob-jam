import test from 'node:test';
import { rehearseVoice } from '../voice-rehearsal.js';

test('direct voice mixes both microphones only with consent and stops on withdrawal',
  {timeout:65000}, t => rehearseVoice(t));
