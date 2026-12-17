// The theme pack contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { themePackContract } from '../src/theme-pack.kit.js';
import { ACME, LIGHT, validateFakePack } from './fakes/extension-points.js';

themePackContract('fake validator', () => ({
  validate: validateFakePack,
  valid: [LIGHT, ACME],
  invalid: [
    { name: 'no id', pack: { ...LIGHT, id: '' }, path: '/id' },
    { name: 'a token the schema does not know', pack: { ...LIGHT, tokens: { color: { neon: '#ff00ff' } } }, path: '/tokens/color/neon' },
    { name: 'a colour that is not a hex value', pack: { ...LIGHT, tokens: { color: { bg: 'white' } } }, path: '/tokens/color/bg' },
    { name: 'a newer schema than this host reads', pack: { ...LIGHT, packSchemaVersion: '2.0.0' }, path: '/packSchemaVersion' },
  ],
}));
