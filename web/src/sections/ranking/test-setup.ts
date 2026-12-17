// Imported by the component tests: jest-dom matchers, and DOM cleanup between tests (Vitest runs without globals).
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
