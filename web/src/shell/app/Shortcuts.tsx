import { Sheet } from '../../ui/index.js';
import type { ShortcutRow } from './shortcut-table.js';

/** The keys that work on this screen (`?`), from the one shortcut table. */
export function Shortcuts({ open, onClose, rows }: { open: boolean; onClose: () => void; rows: readonly ShortcutRow[] }) {
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts">
      <dl className="app-keys">
        {rows.map((r, i) => (
          <div key={`${r.screen}-${r.keys}-${i}`} className="app-keys__row" data-disabled={r.disabled === undefined ? undefined : true}>
            <dt>
              <kbd>{r.keys}</kbd>
            </dt>
            <dd aria-disabled={r.disabled === undefined ? undefined : true}>
              {r.label}
              {r.disabled === undefined ? null : <span className="app-keys__why"> ({r.disabled})</span>}
            </dd>
          </div>
        ))}
      </dl>
    </Sheet>
  );
}

/** The few keys worth a glance, in a line under the screen, from the same table. Not shown where there is no keyboard. */
export function ShortcutHints({ hints }: { hints: readonly ShortcutRow[] }) {
  if (hints.length === 0) return null;
  return (
    <footer className="app-foot" aria-label="Keyboard hints">
      {hints.map((h, i) => (
        <span className="app-foot__hint" key={`${h.screen}-${h.keys}-${i}`} aria-disabled={h.disabled === undefined ? undefined : true} data-disabled={h.disabled === undefined ? undefined : true}>
          <kbd>{h.keys}</kbd> {h.label}
          {h.disabled === undefined ? null : <span className="app-foot__why"> ({h.disabled})</span>}
        </span>
      ))}
    </footer>
  );
}
