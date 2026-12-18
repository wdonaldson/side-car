import { Icon } from '../../ui/index.js';

/**
 * The one message when this page is no longer signed in to the service (AC-F18-8.14): the app was restarted, or another copy replaced the
 * cookie. It is the whole story, so there is no Try again (reading again cannot help) and the screens below keep what they drew.
 */
export function SessionLost() {
  return (
    <div className="ui-notice" data-tone="error" data-kind="session-lost" role="alert">
      <Icon name="error" />
      <div className="ui-notice__text">
        <p className="ui-notice__title">This page is no longer signed in to PR Review Dash.</p>
        <p className="ui-notice__hint">
          Open it again with <code>prdash open</code>. What is on the screen stays as it was, and nothing was changed.
        </p>
      </div>
    </div>
  );
}
