import { Sheet } from '../Sheet.js';
import type { Tab } from './routes.js';

interface Row {
  keys: string;
  does: string;
}

const EVERYWHERE: readonly Row[] = [
  { keys: '/', does: 'Search the queue' },
  { keys: '?', does: 'Show this list' },
  { keys: 'Tab and Shift+Tab', does: 'Move to the next and previous control' },
  { keys: 'Enter', does: 'Activate the focused button or link' },
  { keys: 'Esc', does: 'Close the innermost thing: a menu, this list, the search text; then go back' },
];

/** The keys for the current screen (`?`, AC-F18 keyboard model). Screens add their own rows as they arrive. */
export function Shortcuts({ open, onClose, tab }: { open: boolean; onClose: () => void; tab: Tab }) {
  const here = tab === 'health' || tab === 'settings' || tab === 'about' ? [{ keys: 'Esc', does: 'Go back to where you were' }] : [];
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts">
      <dl className="app-keys">
        {[...EVERYWHERE, ...here].map((r, i) => (
          <div key={`${r.keys}-${i}`} className="app-keys__row">
            <dt>
              <kbd>{r.keys}</kbd>
            </dt>
            <dd>{r.does}</dd>
          </div>
        ))}
      </dl>
    </Sheet>
  );
}
