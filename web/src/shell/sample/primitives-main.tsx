import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../theme/tokens.css';
import { PrimitivesPage } from './PrimitivesPage.js';

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <PrimitivesPage />
  </StrictMode>,
);
