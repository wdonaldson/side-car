import { SampleBanner } from '../SampleBanner.js';
import type { ShellExtension } from './types.js';

/** The banner while sample data is on, with the ways out: leave it, or connect a source in Settings. */
export const sampleBannerExt: ShellExtension = {
  order: 20,
  notice: (shell) =>
    shell.sample.on ? (
      <SampleBanner
        onLeave={shell.sample.leave}
        onConnect={() => {
          shell.sample.leave();
          shell.go({ tab: 'settings', params: {} });
        }}
      />
    ) : undefined,
};
