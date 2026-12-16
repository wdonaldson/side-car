import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Icon, type IconName } from './Icon.js';
import { useLayoutMode } from './layout-mode.js';
import { Popover, type PopoverTriggerProps } from './Popover.js';
import { Sheet } from './Sheet.js';
import './ui.css';

export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Destructive: coloured as a danger action. The label must say what is destroyed. */
  danger?: boolean;
  /** Stays focusable and announced as disabled; choosing it does nothing. */
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuProps {
  /** The menu's accessible name (also the sheet title on a phone). */
  label: string;
  /** Renders the button that opens the menu; spread the props onto it. */
  trigger: (props: PopoverTriggerProps) => ReactElement;
  items: readonly MenuItem[];
}

/**
 * A menu of actions. On tablets and desktops it is a popover with arrow-key navigation; on a phone the same items
 * open in a bottom sheet with 44 px rows (constitution XII). Choosing an item closes the menu and returns focus.
 */
export function Menu({ label, trigger, items }: MenuProps) {
  const mode = useLayoutMode();
  return mode === 'narrow' ? <SheetMenu label={label} trigger={trigger} items={items} /> : <PopoverMenu label={label} trigger={trigger} items={items} />;
}

function Row({ item, close, role }: { item: MenuItem; close: () => void; role?: 'menuitem' }) {
  return (
    <button
      type="button"
      role={role}
      className={`ui-menu-item${item.danger === true ? ' ui-menu-item--danger' : ''}`}
      aria-disabled={item.disabled === true || undefined}
      tabIndex={role === 'menuitem' ? -1 : undefined}
      onClick={() => {
        if (item.disabled === true) return;
        close();
        item.onSelect();
      }}
    >
      {item.icon === undefined ? null : <Icon name={item.icon} />}
      <span>{item.label}</span>
    </button>
  );
}

function PopoverMenu({ label, trigger, items }: MenuProps) {
  return (
    <Popover label={label} role="menu" trigger={trigger}>
      {(close) => <MenuList items={items} close={close} />}
    </Popover>
  );
}

function MenuList({ items, close }: { items: readonly MenuItem[]; close: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === 'ArrowDown' ? (at + 1) % rows.length : e.key === 'ArrowUp' ? (at <= 0 ? rows.length - 1 : at - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
  };
  return (
    <div className="ui-menu" ref={list} onKeyDown={move}>
      {items.map((item) => (
        <Row key={item.id} item={item} close={close} role="menuitem" />
      ))}
    </div>
  );
}

function SheetMenu({ label, trigger, items }: MenuProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      {trigger({ ref: button, onClick: () => setOpen(true), 'aria-expanded': open, 'aria-haspopup': 'dialog', 'aria-controls': undefined })}
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <div className="ui-menu ui-menu--sheet">
          {items.map((item) => (
            <Row key={item.id} item={item} close={() => setOpen(false)} />
          ))}
        </div>
      </Sheet>
    </>
  );
}
