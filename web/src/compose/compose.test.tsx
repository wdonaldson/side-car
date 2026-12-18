// @vitest-environment jsdom
import '../shell/test-setup.js';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from '@prdash/shared';
import { composeShell, type WebContribution } from './context.js';
import { WEB_CONTRIBUTIONS } from './index.js';

// F00 T095 (ADR-0025): the sections' parts of the app are merged by `composeShell`, in the order their panels say.

const api = {} as ApiClient;
const place = { params: {}, setParams: () => undefined } as never;
const panel = (order: number, text: string): WebContribution => ({ settingsPanels: [{ order, render: () => <p>{text}</p> }] });

describe('composeShell', () => {
  it('puts Settings panels in their order, whatever order the contributions come in', () => {
    const shell = composeShell([panel(30, 'third'), panel(10, 'first'), panel(20, 'second')]);
    render(<>{shell.settingsPanels?.(api, place)}</>);
    expect(screen.getAllByRole('paragraph').map((p) => p.textContent)).toEqual(['first', 'second', 'third']);
  });

  it('joins the screens, and renders every bar status and notice', () => {
    const a: WebContribution = { barStatus: () => <i>chip</i>, notice: () => <b>banner</b> };
    const b: WebContribution = { screens: [], barStatus: () => <i>other</i> };
    const shell = composeShell([a, b]);
    render(<>{shell.barStatus?.(api)}{shell.notice?.(api, { openSettings: () => undefined })}</>);
    expect(screen.getByText('chip')).toBeTruthy();
    expect(screen.getByText('other')).toBeTruthy();
    expect(screen.getByText('banner')).toBeTruthy();
    expect(shell.screens).toEqual([]);
  });

  it('gives the shell what the sections gave it: the Full queue and History screens and the five Settings panels', () => {
    const shell = composeShell(WEB_CONTRIBUTIONS);
    expect((shell.screens ?? []).map((s) => s.tab).sort()).toEqual(['history', 'queue']);
    const orders = WEB_CONTRIBUTIONS.flatMap((c) => c.settingsPanels ?? []).map((p) => p.order);
    expect(orders.sort((x, y) => x - y)).toEqual([10, 20, 30, 40, 50]);
  });
});
