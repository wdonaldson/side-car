import { useCallback, useEffect, useState, type Ref } from 'react';
import { ApiError, type ApiClient, type VersionResponse } from '@prdash/shared';
import { Button } from '../Button.js';
import { ErrorState, LoadingRows } from '../states.js';
import { ScreenHeader } from './ScreenHeader.js';

export const README_URL = 'https://github.com/wdonaldson/side-car/blob/main/README.md';
export const ONBOARDING_URL = 'https://github.com/wdonaldson/side-car/blob/main/docs/onboarding.md';

/** How About names what the server reports by id. An unknown id is shown as it is. */
const NAMES: Readonly<Record<string, string>> = {
  github: 'GitHub',
  ado: 'Azure DevOps',
  'azure-devops': 'Azure DevOps',
  'claude-cli': 'Claude Code CLI',
  claude: 'Claude Code CLI',
  mock: 'Mock engine (development only)',
};
export const nameOf = (id: string): string => NAMES[id] ?? id;

type Load = { state: 'loading' } | { state: 'ready'; info: VersionResponse } | { state: 'failed'; message: string };

export interface AboutScreenProps {
  api: ApiClient;
  titleRef: Ref<HTMLHeadingElement>;
  backTo: string | null;
  onBack: () => void;
}

/** About (AC-F18-6.1, 6.2): the helper-tool statement, word for word the README section, then this install. */
export function AboutScreen({ api, titleRef, backTo, onBack }: AboutScreenProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setLoad({ state: 'loading' });
    api.version().then(
      (info) => current && setLoad({ state: 'ready', info }),
      (e: unknown) => current && setLoad({ state: 'failed', message: e instanceof ApiError ? e.message : 'The service did not answer.' }),
    );
    return () => {
      current = false;
    };
  }, [api, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <section className="app-screen" aria-labelledby="about-what">
      <ScreenHeader title="About PR Review Dash" titleRef={titleRef} backTo={backTo} onBack={onBack} />
      <div className="app-about">
        <article className="app-card app-card--wide" aria-labelledby="about-what">
          <h2 id="about-what">What this tool is, and what it is not</h2>
          <p>
            PR Review Dash is a <strong>helper tool</strong>. Your repositories and the platforms that host them, GitHub and Azure DevOps, are the <strong>systems of record</strong>. Every pull request,
            review, vote, comment, policy and merge lives there and stays there.
          </p>
          <p>
            The app does not replace them. It is a harness for the load that comes from working across many systems, organisations, projects and repositories at once. It brings everything into one
            queue, ranks it, helps you review it, and sends your actions back to the platform. Things to know:
          </p>
          <ul>
            <li>
              <strong>The platform decides.</strong> Branch policies, required reviewers, checks and permissions are enforced by GitHub and Azure DevOps, not by this app. If the two ever disagree, the
              platform is right.
            </li>
            <li>
              <strong>Your actions happen on the platform.</strong> An approval, comment or merge made here is posted to GitHub or Azure DevOps under your own account, only when you click. You can always
              open the PR there and carry on.
            </li>
            <li>
              <strong>Local data is a working copy.</strong> The SQLite file holds a cache of PRs plus your own notes, review progress, history and AI findings. Deleting it loses those notes and that
              history, but no pull request or review.
            </li>
            <li>
              <strong>Nothing changes for your team.</strong> Colleagues who don&rsquo;t use the app see normal reviews and comments on the platform.
            </li>
          </ul>
        </article>

        {load.state === 'loading' ? (
          <div className="app-card app-card--wide">
            <LoadingRows count={2} label="Loading version, data folder, sources and engines" />
          </div>
        ) : load.state === 'failed' ? (
          <div className="app-card app-card--wide">
            <ErrorState tone="warning" title="Could not read this install's details" hint={`${load.message} The statement above is still right.`}>
              <Button variant="primary" onClick={retry}>
                Try again
              </Button>
            </ErrorState>
          </div>
        ) : (
          <>
            <section className="app-card" aria-labelledby="about-install">
              <h2 id="about-install">This install</h2>
              <dl>
                <dt>Version</dt>
                <dd>{load.info.version}</dd>
                <dt>Data folder</dt>
                <dd className="app-path">{load.info.dataDir === '' ? 'Not reported' : load.info.dataDir}</dd>
                <dt>Licence</dt>
                <dd>{load.info.licence}. Free to use, change and share.</dd>
              </dl>
            </section>
            <section className="app-card" aria-labelledby="about-links">
              <h2 id="about-links">Read more</h2>
              <div className="app-links">
                <a href={README_URL} target="_blank" rel="noopener noreferrer">
                  README (opens in a new tab)
                </a>
                <a href={ONBOARDING_URL} target="_blank" rel="noopener noreferrer">
                  Onboarding guide (opens in a new tab)
                </a>
              </div>
            </section>
            <section className="app-card" aria-labelledby="about-sources">
              <h2 id="about-sources">Connected sources</h2>
              {load.info.sources.length === 0 ? (
                <p>No source is connected yet.</p>
              ) : (
                <ul>
                  {load.info.sources.map((s) => (
                    <li key={s.id}>{nameOf(s.id)}</li>
                  ))}
                </ul>
              )}
              <p className="app-note">Only the platforms you connected. Tokens, keys and passwords are never shown here or stored in the database: only where to find them.</p>
            </section>
            <section className="app-card" aria-labelledby="about-engines">
              <h2 id="about-engines">Review engines</h2>
              {load.info.engines.length === 0 ? (
                <p>No review engine is set up yet.</p>
              ) : (
                <ul>
                  {load.info.engines.map((e) => (
                    <li key={e.id}>{nameOf(e.id)}</li>
                  ))}
                </ul>
              )}
              <p className="app-note">An engine runs only on a PR you chose, or one your auto-review rules match, and nothing it finds is posted without your click.</p>
            </section>
          </>
        )}
      </div>
    </section>
  );
}
