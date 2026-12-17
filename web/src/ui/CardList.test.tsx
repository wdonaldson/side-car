// @vitest-environment jsdom
import './test-setup.js';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CardList, type CardListProps } from './CardList.js';

interface Pr {
  id: string;
  title: string;
}
const prs: Pr[] = [
  { id: 'a', title: 'Add retry to the Contoso billing client' },
  { id: 'b', title: 'Fix the Acme export timeout' },
  { id: 'c', title: 'Rename widgets' },
];

function list(props: Partial<CardListProps<Pr>> = {}) {
  return render(
    <CardList
      label="Pull requests"
      items={prs}
      getKey={(p) => p.id}
      renderCard={(p) => (
        <>
          <span>{p.title}</span>
          <button>Snooze</button>
        </>
      )}
      {...props}
    />,
  );
}

const options = () => screen.getAllByRole('option');

describe('CardList', () => {
  it('is a labelled listbox of options with one tab stop', () => {
    list();
    expect(screen.getByRole('listbox', { name: 'Pull requests' })).toBeInTheDocument();
    expect(options()).toHaveLength(3);
    expect(options().filter((o) => o.tabIndex === 0)).toHaveLength(1);
    expect(options()[0]).toHaveAttribute('tabindex', '0');
  });

  it('puts the tab stop on the selected card', () => {
    list({ selectedKey: 'b' });
    expect(options()[1]).toHaveAttribute('tabindex', '0');
    expect(options()[1]).toHaveAttribute('aria-selected', 'true');
    expect(options()[0]).toHaveAttribute('tabindex', '-1');
  });

  it('j and k select the next and previous card and move focus', async () => {
    const onSelect = vi.fn();
    list({ onSelect });
    options()[0]?.focus();
    await userEvent.keyboard('j');
    expect(options()[1]).toHaveFocus();
    expect(options()[1]).toHaveAttribute('aria-selected', 'true');
    expect(onSelect).toHaveBeenLastCalledWith('b', prs[1]);
    await userEvent.keyboard('jk');
    expect(options()[1]).toHaveFocus();
    expect(options()[1]).toHaveAttribute('tabindex', '0');
    expect(options()[2]).toHaveAttribute('tabindex', '-1');
  });

  it('arrows, Home and End work too, and the ends do not wrap', async () => {
    list();
    options()[0]?.focus();
    await userEvent.keyboard('{End}');
    expect(options()[2]).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(options()[2]).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(options()[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(options()[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(options()[1]).toHaveFocus();
  });

  it('Enter and Space open the focused card', async () => {
    const onActivate = vi.fn();
    list({ onActivate });
    options()[1]?.focus();
    await userEvent.keyboard('{Enter}');
    expect(onActivate).toHaveBeenLastCalledWith('b', prs[1]);
    await userEvent.keyboard(' ');
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('a click selects and opens a card', async () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    list({ onSelect, onActivate });
    await userEvent.click(screen.getByText('Rename widgets'));
    expect(onSelect).toHaveBeenCalledWith('c', prs[2]);
    expect(onActivate).toHaveBeenCalledWith('c', prs[2]);
    expect(options()[2]).toHaveAttribute('aria-selected', 'true');
  });

  it('leaves keys and clicks alone when a control inside a card has focus', async () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    list({ onSelect, onActivate });
    screen.getAllByRole('button', { name: 'Snooze' })[0]?.focus();
    await userEvent.keyboard('jk{Enter}');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('works controlled', async () => {
    function Controlled() {
      const [key, setKey] = useState<string | null>('a');
      return (
        <CardList label="PRs" items={prs} getKey={(p) => p.id} selectedKey={key} onSelect={setKey} renderCard={(p) => p.title} />
      );
    }
    render(<Controlled />);
    options()[0]?.focus();
    await userEvent.keyboard('j');
    expect(options()[1]).toHaveAttribute('aria-selected', 'true');
    expect(options()[0]).toHaveAttribute('aria-selected', 'false');
  });

  it('tells the card renderer whether it is selected', () => {
    list({ selectedKey: 'a', renderCard: (p, s) => `${p.title}|${s.selected}|${s.index}` });
    expect(options()[0]).toHaveTextContent('Add retry to the Contoso billing client|true|0');
    expect(options()[1]).toHaveTextContent('Fix the Acme export timeout|false|1');
  });

  it('shows an empty state instead of an empty listbox', () => {
    list({ items: [], empty: <p>No pull requests match Mine.</p> });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByText('No pull requests match Mine.')).toBeInTheDocument();
  });

  it('has a default empty state', () => {
    list({ items: [] });
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });

  it('shows a busy loading state, with a spoken label, while loading', () => {
    list({ loading: true, loadingCount: 4 });
    expect(screen.queryByRole('listbox')).toBeNull();
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveTextContent('Loading Pull requests');
    expect(document.querySelectorAll('.ui-skeleton')).toHaveLength(4);
  });

  it('renders long unbroken text without special handling', () => {
    const long = 'x'.repeat(400);
    list({ items: [{ id: 'z', title: long }] });
    expect(screen.getByText(long)).toBeInTheDocument();
  });
});

describe('CardList global keys', () => {
  it('j and k select when focus is on the page, not on a control', () => {
    const onSelect = vi.fn();
    list({ globalKeys: true, onSelect, selectedKey: 'a' });
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(onSelect).toHaveBeenLastCalledWith('b', prs[1]);
  });

  it('ignores keys typed into a field or on a button, and with modifiers', () => {
    const onSelect = vi.fn();
    render(
      <>
        <input aria-label="search" />
        <CardList label="PRs" items={prs} getKey={(p) => p.id} renderCard={(p) => p.title} globalKeys onSelect={onSelect} selectedKey="a" />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('search'), { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'j', ctrlKey: true });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('a key the list handled is not handled again by the page, even when the event cannot be cancelled', () => {
    const onSelect = vi.fn();
    list({ globalKeys: true, onSelect, selectedKey: 'a' });
    fireEvent.keyDown(screen.getAllByRole('option')[0] as HTMLElement, { key: 'j', cancelable: false });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('b', prs[1]);
  });

  it('is off unless asked for', () => {
    const onSelect = vi.fn();
    list({ onSelect, selectedKey: 'a' });
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('CardList renderAside (D8: a listbox may hold only options)', () => {
  it('puts a card\'s link beside its option, not inside it, so options stay plain text for a screen reader', () => {
    list({ renderAside: (p) => <a href={`https://example.com/${p.id}`}>Open {p.id}</a> });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    for (const o of options) expect(o.querySelector('a')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open a' })).toBeInTheDocument();
    expect(screen.getByRole('listbox').querySelectorAll('li[role="presentation"]')).toHaveLength(3);
  });

  it('a click on the aside link does not open the card, and a click on the card does', async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    list({ onActivate, renderAside: (p) => <a href={`#${p.id}`}>Open {p.id}</a> });
    await user.click(screen.getByRole('link', { name: 'Open b' }));
    expect(onActivate).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('option')[1] as HTMLElement);
    expect(onActivate).toHaveBeenCalledWith('b', prs[1]);
  });

  it('keeps one tab stop and the selection on options when asides are present', () => {
    list({ selectedKey: 'b', renderAside: (p) => <a href={`#${p.id}`} tabIndex={-1}>Open {p.id}</a> });
    expect(screen.getAllByRole('option').filter((o) => o.tabIndex === 0)).toHaveLength(1);
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
  });
});

describe('CardList re-render with new data (AC-F02-5.1: keyboard focus survives)', () => {
  it('@AC-F02-5.1 keeps the focused card focused when the same PRs arrive again as new objects, changed and reordered', () => {
    const { rerender } = render(<CardList label="Pull requests" items={prs} getKey={(p) => p.id} renderCard={(p) => <span>{p.title}</span>} />);
    const focused = screen.getAllByRole('option')[1] as HTMLElement;
    focused.focus();
    expect(focused).toHaveFocus();
    const next = [{ id: 'c', title: 'Rename widgets (edited)' }, { id: 'b', title: 'Fix the Acme export timeout (edited)' }, { id: 'a', title: 'Add retry to the Contoso billing client' }, { id: 'd', title: 'New PR' }];
    rerender(<CardList label="Pull requests" items={next} getKey={(p) => p.id} renderCard={(p) => <span>{p.title}</span>} />);
    const after = screen.getByRole('option', { name: /Fix the Acme export timeout \(edited\)/ });
    expect(after).toHaveFocus();
    expect(after).toBe(focused);
  });
});
