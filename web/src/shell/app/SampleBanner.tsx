import { Button, Icon } from '../../ui/index.js';

export interface SampleBannerProps {
  /** Back to the empty state the user came from. */
  onLeave: () => void;
  /** Leave sample data and open Settings, Sources. */
  onConnect: () => void;
}

/**
 * The one label every screen carries while sample data is on (AC-F18-8.10): these are made-up pull requests, nothing here is real or
 * saved, and a click leaves (AC-F18-8.13). It replaces the sync notice, which is about real sources. Announced politely when it appears.
 */
export function SampleBanner({ onLeave, onConnect }: SampleBannerProps) {
  return (
    <div className="ui-notice app-sample-banner" data-tone="warning" data-kind="sample" role="status">
      <Icon name="info" />
      <div className="ui-notice__text">
        <p className="ui-notice__title">Sample data</p>
        <p className="ui-notice__hint">Made-up pull requests. Nothing here is real or saved.</p>
      </div>
      <Button onClick={onLeave}>Leave sample data</Button>
      <Button variant="primary" onClick={onConnect}>
        Connect a source
      </Button>
    </div>
  );
}
