import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/tokens.css';
import { composeShell } from './compose/context.js';
import { WEB_CONTRIBUTIONS } from './compose/index.js';
import { Shell } from './shell/Shell.js';

// What the sections give the shell (F02 decision 13): their screens, Settings panels, bar status and notice, each section's own file in
// `compose/` (ADR-0025) and listed by a generated index. This file composes none of them by hand, so a PR that adds a section's screen
// does not touch it.
const shell = composeShell(WEB_CONTRIBUTIONS);

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <Shell {...shell} />
  </StrictMode>,
);
