import { Button, IconButton } from '../../ui/index.js';
import { Icon, ICON_NAMES } from '../../ui/index.js';
import { Menu } from '../../ui/index.js';
import { Popover } from '../../ui/index.js';
import { ErrorState, NoData, type DataStateRead, type NoDataFacts, type NoDataView } from '../../ui/index.js';
import { Toggle } from '../../ui/index.js';
import { ScreenHeader } from '../app/ScreenHeader.js';
import '../app/app.css';
import { useState } from 'react';
import { Tag } from '../../ui/index.js';
import { Tooltip } from '../../ui/index.js';
import './sample.css';

function Switches() {
  const [a, setA] = useState(false);
  const [b, setB] = useState(true);
  return (
    <div className="sample-stack">
      <Toggle checked={a} onChange={setA} label="Review my PRs automatically" hint="Runs on this machine only." />
      <Toggle checked={b} onChange={setB} label="Show closed PRs in History" />
      <Toggle checked={false} onChange={() => undefined} label="Notify about new PRs" disabled />
    </div>
  );
}

/** Every button, tag, tooltip, icon, switch, menu, popover and error state in one page, for the e2e proof and the evidence screenshots. */
export function ComponentsGallery() {
  return (
    <div className="sample-stack gallery">
      <h2>Buttons</h2>
      <div className="gallery-row">
        <Button>Default</Button>
        <Button variant="primary" icon="check">
          Approve
        </Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger" icon="close">
          Discard draft
        </Button>
        <Button disabled>Disabled</Button>
        <Button loading variant="primary">
          Posting
        </Button>
      </div>
      <h2>Icon buttons</h2>
      <div className="gallery-row">
        <Tooltip content="Search">
          <IconButton icon="search" label="Search" />
        </Tooltip>
        <IconButton icon="settings" label="Settings" variant="default" />
        <IconButton icon="more" label="More actions" />
        <IconButton icon="close" label="Close" variant="danger" />
        <IconButton icon="check" label="Approving" loading variant="primary" />
      </div>
      <h2>Tags</h2>
      <div className="gallery-row">
        <Tag>Needs review</Tag>
        <Tag tone="info" icon="requested">
          Requested
        </Tag>
        <Tag tone="success" icon="check">
          Checks passed
        </Tag>
        <Tag tone="warning" icon="stale">
          Stale 5d
        </Tag>
        <Tag tone="danger" icon="alert">
          High risk
        </Tag>
        <Tooltip content="Raised to the top of your queue by auto-review" focusable>
          <Tag tone="ai" icon="ai">
            Raised by AI
          </Tag>
        </Tooltip>
        <Tag tone="warning" icon="alert">
          Waiting on a reviewer from the billing reconciliation platform team for more than two working weeks
        </Tag>
      </div>
      <h2>Switches</h2>
      <Switches />
      <h2>Menus and popovers</h2>
      <div className="gallery-row">
        <Menu
          label="PR actions"
          trigger={(p) => (
            <Button {...p} icon="more">
              Actions
            </Button>
          )}
          items={[
            { id: 'snooze', label: 'Snooze until tomorrow', icon: 'stale', onSelect: () => undefined },
            { id: 'open', label: 'Open in GitHub', icon: 'external', onSelect: () => undefined },
            { id: 'merge', label: 'Merge when ready', disabled: true, onSelect: () => undefined },
            { id: 'drop', label: 'Remove from my queue', icon: 'close', danger: true, onSelect: () => undefined },
          ]}
        />
        <Popover
          label="Filters"
          trigger={(p) => (
            <Button {...p} icon="settings">
              Filters
            </Button>
          )}
        >
          <Switches />
        </Popover>
      </div>
      <h2>Open in the platform</h2>
      <ScreenHeader title="billing-api#412" titleRef={null} openIn={{ platform: 'github', href: 'https://github.com/contoso/billing-api/pull/412' }} />
      <ScreenHeader title="web-app#88" titleRef={null} openIn={{ platform: 'ado', href: 'https://dev.azure.com/acme/web/_git/web-app/pullrequest/88' }} />
      <ScreenHeader title="exports#7" titleRef={null} openIn={{ platform: 'github', href: 'https://github.com/acme/exports/pull/7', compact: true }} />
      <h2>Error states</h2>
      <ErrorState title="Could not load pull requests" hint="Nothing was changed. Try again in a moment.">
        <Button variant="primary">Retry</Button>
      </ErrorState>
      <ErrorState tone="warning" title="You are offline" hint="Showing the list from 14 minutes ago." />
      <h2>Why a screen is empty</h2>
      <div className="gallery-no-data">
        {NO_DATA_STATES.map((n) => (
          <NoData key={n.name} read={n.read} view={n.view} facts={n.facts ?? {}} now={() => NO_DATA_NOW} canSample={n.canSample ?? false} onAction={() => undefined} />
        ))}
      </div>
      <h2>Icons</h2>
      <ul className="gallery-icons">
        {ICON_NAMES.map((name) => (
          <li key={name}>
            <Icon name={name} />
            <span>{name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const NO_DATA_NOW = Date.UTC(2026, 11, 16, 14, 0);
const ready = (phase: 'no-source' | 'first-sync' | 'problem' | 'ready', sources: Extract<DataStateRead, { state: 'ready' }>['data']['sources'], openPrs: number | null): DataStateRead => ({ state: 'ready', data: { phase, sources, openPrs } });
const contoso = { sourceId: 'gh:contoso', displayName: 'Contoso', state: 'synced', credential: 'ok' } as const;
/** Every state of `NoData`, so the gallery's axe run covers each in both themes. */
const NO_DATA_STATES: readonly { name: string; read: DataStateRead; view: NoDataView; facts?: NoDataFacts; canSample?: boolean }[] = [
  { name: 'no source', read: ready('no-source', [], null), view: 'focus', canSample: true },
  { name: 'first sync', read: ready('first-sync', [{ ...contoso, state: 'syncing', credential: 'unknown' }], null), view: 'queue' },
  { name: 'refused', read: ready('problem', [{ ...contoso, state: 'failed', credential: 'refused', reason: 'credential rejected' }], null), view: 'queue' },
  { name: 'rate limited', read: ready('problem', [{ ...contoso, state: 'partial', reason: 'rate-limited', resumeAt: NO_DATA_NOW + 300_000 }], null), view: 'history' },
  { name: 'filtered', read: ready('ready', [contoso], 6), view: 'queue', facts: { total: 6, filteredOut: 6, filters: 'Source: GitHub' } },
  { name: 'nothing waiting', read: ready('ready', [contoso], 4), view: 'focus', facts: { openInSources: 4 } },
  { name: 'planned', read: ready('ready', [contoso], 4), view: 'focus', facts: { planned: true } },
  { name: 'not enough history', read: ready('ready', [contoso], 4), view: 'health', facts: { historyDays: 1, neededDays: 14 } },
  { name: 'read failed', read: { state: 'failed', message: 'The service did not answer.' }, view: 'queue' },
];
