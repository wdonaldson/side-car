import type { Preview } from '@storybook/react-vite';
import { useEffect } from 'react';
import { LayoutModeContext, type LayoutMode } from '../src/shell/layout-mode.js';
import '../src/theme/tokens.css';

// Viewports are the three Playwright projects (phone 390, tablet 768, desktop 1440; constitution XII).
const preview: Preview = {
  parameters: {
    layout: 'fullscreen',
    viewport: {
      options: {
        phone: { name: 'Phone 390', styles: { width: '390px', height: '844px' }, type: 'mobile' },
        tablet: { name: 'Tablet 768', styles: { width: '768px', height: '1024px' }, type: 'tablet' },
        desktop: { name: 'Desktop 1440', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
      },
    },
    a11y: { test: 'error' },
  },
  initialGlobals: { theme: 'light', brand: 'default', viewport: { value: 'desktop', isRotated: false } },
  globalTypes: {
    brand: {
      description: 'Brand pack (the sample client pack restyles the accent, selection and top bar)',
      toolbar: {
        title: 'Brand pack',
        icon: 'paintbrush',
        items: [
          { value: 'default', title: 'PR Review Dash' },
          { value: 'contoso', title: 'Contoso Code Review (sample client pack)' },
        ],
        dynamicTitle: true,
      },
    },
    theme: {
      description: 'Colour theme (tokens.css)',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  decorators: [
    (Story, context) => {
      const theme = context.globals['theme'] === 'dark' ? 'dark' : 'light';
      const brand = context.globals['brand'] === 'contoso' ? 'contoso' : 'default';
      useEffect(() => {
        document.documentElement.dataset['theme'] = theme;
      }, [theme]);
      useEffect(() => {
        if (brand === 'default') Reflect.deleteProperty(document.documentElement.dataset, 'brand');
        else document.documentElement.dataset['brand'] = brand;
      }, [brand]);
      // A story can pin the layout (parameters.layoutMode) so it renders the same whatever size the preview is.
      const pinned = context.parameters['layoutMode'] as LayoutMode | undefined;
      return pinned === undefined ? (
        <Story />
      ) : (
        <LayoutModeContext.Provider value={pinned}>
          <Story />
        </LayoutModeContext.Provider>
      );
    },
  ],
};

export default preview;
