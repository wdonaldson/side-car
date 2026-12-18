import type { Clock, Criterion, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { GLOBAL, createMemoryScopeTree, createSettings, createSettingsRegistry } from '../../settings/index.js';
import { createSqliteSettingsStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories } from '../../storage/index.js';
import { loadBuiltinPack } from '../app/builtin.js';
import { CRITERIA_KEY, registerCriteriaSettings } from '../app/settings.js';
import { QUIET_DAYS, activityAndEvent, createCriteriaService } from '../app/service.js';
import { createCriteriaEngine } from './internal.js';
import { criterion } from './helpers.js';

// F17 T010 (AC-F17-1.1, AC-F17-1.3, AC-F17-3.2): every change is validated, versioned, recorded and announced in one unit of work.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const repoA: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const repoB: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/web' };
const builtin = loadBuiltinPack();
const base = (id: string): Criterion => builtin.criteria.find((c) => c.id === id) as Criterion;

function setup(opts: { builtin?: typeof builtin; now?: () => number; onChange?: () => void } = {}) {
  const db = openMemoryStorage();
  let n = 0;
  let t = 1_000;
  const clock: Clock = { now: opts.now ?? (() => (t += 10)), localDay: () => '2026-12-17' };
  const ids: Ids = { ulid: () => `U${String(++n).padStart(20, '0')}` as Ulid };
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: clock.now, ulid: ids.ulid, localDay: clock.localDay });
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repoA, org);
  tree.add(repoB, org);
  const settingsRegistry = createSettingsRegistry();
  const pack = opts.builtin ?? builtin;
  registerCriteriaSettings(settingsRegistry, pack);
  const settings = createSettings({ registry: settingsRegistry, store: createSqliteSettingsStore(db), tree, clock, ids });
  const service = createCriteriaService({
    unitOfWork: registry.unitOfWork(), resolver: settings.resolver, engine: createCriteriaEngine(), builtin: pack, clock, ids, record: activityAndEvent({ ids }), ...(opts.onChange === undefined ? {} : { onChange: opts.onChange }),
  });
  const activity = () => (db.prepare("SELECT * FROM activity_entry WHERE kind = 'criteria' ORDER BY at, id").all() as { subject: string; summary: string; data: string }[]);
  const events = () => (db.prepare("SELECT kind, event_key FROM change_event WHERE kind = 'criteria.changed' ORDER BY seq").all() as { kind: string; event_key: string }[]);
  const rows = () => (db.prepare("SELECT item_id, scope_ref FROM setting_override WHERE key = ?").all(CRITERIA_KEY) as { item_id: string; scope_ref: string }[]);
  return { service, db, activity, events, rows, settings };
}
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r as Extract<T, { ok: true }>;
};
const custom = (label: string, over: Record<string, unknown> = {}): Criterion =>
  criterion({ fact: 'size.linesChanged', op: 'lte', value: 50 }, { id: `view.custom.${label}`, label, group: 'Custom', then: { section: 'my-queue' }, ...over });

describe('save', () => {
  it('gives the service-owned version, 1, 2, 3, whatever the client sends, and writes the setting', async () => {
    const { service, rows } = setup();
    const a = ok(await service.save({ criterion: { ...custom('tiny'), version: 99 }, scope: GLOBAL, fromVersion: 0 }, me));
    const b = ok(await service.save({ criterion: { ...custom('tiny'), label: 'Tiny PRs' }, scope: GLOBAL, fromVersion: 1 }, me));
    const c = ok(await service.save({ criterion: { ...custom('tiny'), label: 'Tiny' }, scope: GLOBAL, fromVersion: 2 }, me));
    expect([a.version, b.version, c.version]).toEqual([1, 2, 3]);
    expect(c.criterion.version).toBe(3);
    expect(rows()).toEqual([{ item_id: 'view.custom.tiny', scope_ref: 'global' }]);
    const listed = (await service.list(repoA, me)).find((r) => r.criterion.id === 'view.custom.tiny');
    expect(listed?.criterion).toMatchObject({ label: 'Tiny', version: 3 });
    expect(listed?.from).toEqual(GLOBAL);
  });

  it('refuses a stale starting version and writes nothing: two windows, one wins', async () => {
    const { service, activity } = setup();
    ok(await service.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me));
    ok(await service.save({ criterion: { ...custom('tiny'), label: 'Window A' }, scope: GLOBAL, fromVersion: 1 }, me));
    const late = await service.save({ criterion: { ...custom('tiny'), label: 'Window B' }, scope: GLOBAL, fromVersion: 1 }, me);
    expect(late).toEqual({ ok: false, reason: 'stale', latest: 2 });
    expect((await service.list(GLOBAL, me)).find((r) => r.criterion.id === 'view.custom.tiny')?.criterion.label).toBe('Window A');
    expect(activity()).toHaveLength(2);
  });

  it('refuses an invalid criterion with every issue, naming the floor, and writes nothing', async () => {
    const { service, rows, activity, events } = setup();
    const bad = criterion({ fact: 'ai.state', op: 'eq', value: 'none' }, { id: 'fastpath.custom.x', kind: 'fast-path', label: 'x', then: undefined });
    const r = await service.save({ criterion: bad, scope: GLOBAL, fromVersion: 0 }, me);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason === 'invalid' && r.issues.map((i) => i.floor)).toContain('ai-quarantine');
    const write = { ...custom('x'), then: { section: 'my-queue', post: true } };
    const w = await service.save({ criterion: write as Criterion, scope: GLOBAL, fromVersion: 0 }, me);
    expect(w.ok === false && w.reason === 'invalid' && w.issues.map((i) => i.floor)).toContain('no-write');
    expect([rows(), activity(), events()]).toEqual([[], [], []]);
  });

  it('refuses a locked criterion, at any scope, however it is changed', async () => {
    const locked = { ...base('view.github'), then: { ...base('view.github').then, locked: true } };
    const pack = { ...builtin, criteria: builtin.criteria.map((c) => (c.id === 'view.github' ? locked : c)) };
    const { service } = setup({ builtin: pack });
    for (const scope of [GLOBAL, repoA]) {
      const r = await service.save({ criterion: { ...locked, enabled: false }, scope, fromVersion: 0 }, me);
      expect(r.ok === false && r.reason).toBe('locked');
    }
    expect((await service.disable({ criterionId: 'view.github', scope: GLOBAL, fromVersion: 0 }, me)).ok).toBe(false);
    expect((await service.list(GLOBAL, me)).find((r) => r.criterion.id === 'view.github')?.locked).toBe(true);
  });

  it('lets a repo change only enabled and parameters of a criterion, and says why when it changes more', async () => {
    const { service } = setup();
    const high = base('risk.high');
    const paths = { ...high.params?.['paths'], default: ['**/billing/**'] } as NonNullable<Criterion['params']>[string];
    ok(await service.save({ criterion: { ...high, params: { paths } }, scope: repoA, fromVersion: 0 }, me));
    const r = await service.save({ criterion: { ...high, when: { fact: 'isDraft', op: 'eq', value: true } }, scope: repoB, fromVersion: 0 }, me);
    expect(r.ok === false && r.reason === 'invalid' && r.issues[0]?.message).toMatch(/only whether risk\.high is on and its parameters/);
  });

  it('records an Activity entry naming the scope and the versions, and one criteria.changed event, per change', async () => {
    const { service, activity, events } = setup();
    ok(await service.save({ criterion: custom('tiny'), scope: repoA, fromVersion: 0 }, me));
    ok(await service.save({ criterion: { ...custom('tiny'), label: 'Tiny 2' }, scope: repoA, fromVersion: 1 }, me));
    const a = activity();
    expect(a).toHaveLength(2);
    expect(a[1]).toMatchObject({ subject: repoA.key });
    expect(JSON.parse(a[1]?.data ?? '{}')).toEqual({ kind: 'criteria', criterionId: 'view.custom.tiny', fromVersion: 1, toVersion: 2, scope: repoA.key });
    expect(a[1]?.summary).toContain(repoA.key);
    expect(events().map((e) => e.event_key)).toEqual([`criteria.changed:${repoA.key}:view.custom.tiny:1:save`, `criteria.changed:${repoA.key}:view.custom.tiny:2:save`]);
  });

  it('rolls everything back if the change cannot be recorded: no setting, no history, no event', async () => {
    const s = setup();
    // a recorder that throws after the setting and the history rows are written
    const reg = createUnitOfWork(s.db);
    registerStorageRepositories(reg, { now: () => 5, ulid: (() => { let k = 0; return () => `R${String(++k).padStart(20, '0')}` as Ulid; })(), localDay: () => 'd' });
    const failing = createCriteriaService({ unitOfWork: reg.unitOfWork(), resolver: s.settings.resolver, engine: createCriteriaEngine(), builtin, clock: { now: () => 5 }, ids: { ulid: () => 'U1' as Ulid }, record: () => { throw new Error('the Activity log is full'); } });
    await expect(failing.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me)).rejects.toThrow(/Activity log is full/);
    expect(s.rows()).toEqual([]);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM criterion_version').get()).toEqual({ n: 0 });
  });
});

describe('restore', () => {
  it('writes the old value as a new latest version, naming the one it copied, and leaves the old rows alone', async () => {
    const { service } = setup();
    ok(await service.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me));
    ok(await service.save({ criterion: { ...custom('tiny'), label: 'Second' }, scope: GLOBAL, fromVersion: 1 }, me));
    const r = ok(await service.restore({ criterionId: 'view.custom.tiny', scope: GLOBAL, toVersion: 1, fromVersion: 2 }, me));
    expect(r).toMatchObject({ version: 3, criterion: { label: 'tiny', version: 3 } });
    const history = await service.versions('view.custom.tiny', GLOBAL, me);
    expect(history.map((h) => [h.version, h.action, h.restoredFrom])).toEqual([[3, 'restore', 1], [2, 'save', null], [1, 'save', null]]);
    expect(JSON.parse(history[2]?.value ?? '{}').label).toBe('tiny');
    expect(JSON.parse(history[1]?.value ?? '{}').label).toBe('Second');
  });

  it('refuses a version that does not exist, a stale start, and a version the catalogue no longer accepts', async () => {
    const { service, db } = setup();
    ok(await service.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me));
    expect((await service.restore({ criterionId: 'view.custom.tiny', scope: GLOBAL, toVersion: 7, fromVersion: 1 }, me)).ok).toBe(false);
    expect(await service.restore({ criterionId: 'view.custom.tiny', scope: GLOBAL, toVersion: 1, fromVersion: 0 }, me)).toEqual({ ok: false, reason: 'stale', latest: 1 });
    // an old version that names a fact the catalogue has since dropped: written straight into history
    db.exec('DROP TRIGGER criterion_version_no_update');
    db.prepare("UPDATE criterion_version SET value = ? WHERE version = 1").run(JSON.stringify(criterion({ fact: 'gone.fact', op: 'eq', value: 1 }, { id: 'view.custom.tiny', label: 'Old', then: { section: 'my-queue' } })));
    const r = await service.restore({ criterionId: 'view.custom.tiny', scope: GLOBAL, toVersion: 1, fromVersion: 1 }, me);
    expect(r.ok === false && r.reason).toBe('invalid');
  });
});

describe('copy, disable, delete and reset', () => {
  it('copies a criterion to a new custom one with its own id and version 1, never locked', async () => {
    const { service } = setup();
    const a = ok(await service.copy({ criterionId: 'view.past-p75-wait', scope: GLOBAL, label: 'Slow ones, mine' }, me));
    const b = ok(await service.copy({ criterionId: 'view.past-p75-wait', scope: GLOBAL, label: 'Slow ones, mine' }, me));
    expect([a.criterion.id, b.criterion.id]).toEqual(['view.custom.slow-ones-mine', 'view.custom.slow-ones-mine-2']);
    expect(a.criterion).toMatchObject({ label: 'Slow ones, mine', group: 'Custom', version: 1, enabled: true });
    expect(a.criterion.when).toEqual(base('view.past-p75-wait').when);
  });

  it('turns a built-in off at a scope as an override and a custom one off in place, and says when it is already off', async () => {
    const { service } = setup();
    ok(await service.disable({ criterionId: 'view.past-p75-wait', scope: repoA, fromVersion: 0 }, me));
    expect((await service.list(repoA, me)).find((r) => r.criterion.id === 'view.past-p75-wait')?.criterion.enabled).toBe(false);
    expect((await service.list(repoB, me)).find((r) => r.criterion.id === 'view.past-p75-wait')?.criterion.enabled).toBe(true);
    expect((await service.versions('view.past-p75-wait', repoA, me))[0]?.action).toBe('disable');
    const again = await service.disable({ criterionId: 'view.past-p75-wait', scope: repoA, fromVersion: 1 }, me);
    expect(again.ok === false && again.reason).toBe('nothing-to-do');
  });

  it('deletes a custom criterion from the queue and keeps its history, which can be read and restored', async () => {
    const { service } = setup();
    ok(await service.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me));
    ok(await service.save({ criterion: { ...custom('tiny'), label: 'Tiny 2' }, scope: GLOBAL, fromVersion: 1 }, me));
    expect(await service.delete({ criterionId: 'view.custom.tiny', scope: GLOBAL }, me)).toEqual({ ok: true });
    expect((await service.list(GLOBAL, me)).find((r) => r.criterion.id === 'view.custom.tiny')).toBeUndefined();
    const history = await service.versions('view.custom.tiny', GLOBAL, me);
    expect(history.map((h) => h.action)).toEqual(['delete', 'save', 'save']);
    expect(JSON.parse(history[0]?.value ?? '{}').label).toBe('Tiny 2');
    const back = ok(await service.restore({ criterionId: 'view.custom.tiny', scope: GLOBAL, toVersion: 1, fromVersion: 3 }, me));
    expect(back.version).toBe(4);
    expect((await service.list(GLOBAL, me)).find((r) => r.criterion.id === 'view.custom.tiny')?.criterion.label).toBe('tiny');
  });

  it('will not delete a built-in, only turn it off or reset it', async () => {
    const { service } = setup();
    const r = await service.delete({ criterionId: 'view.past-p75-wait', scope: GLOBAL }, me);
    expect(r.ok === false && r.reason).toBe('not-allowed');
    expect((r as { message: string }).message).toMatch(/turn it off, or reset/);
  });

  it('resets an override so the scope above shows through, keeping the history, and refuses when there is none', async () => {
    const { service, rows } = setup();
    const high = base('risk.high');
    const paths = { ...high.params?.['paths'], default: ['x/**'] } as NonNullable<Criterion['params']>[string];
    ok(await service.save({ criterion: { ...high, params: { paths } }, scope: repoA, fromVersion: 0 }, me));
    expect(await service.reset({ criterionId: 'risk.high', scope: repoA }, me)).toEqual({ ok: true });
    expect(rows()).toEqual([]);
    const after = (await service.list(repoA, me)).find((r) => r.criterion.id === 'risk.high');
    expect(after?.from).toBe('default');
    expect(after?.criterion.params).toEqual(high.params);
    expect((await service.versions('risk.high', repoA, me)).map((h) => h.action)).toEqual(['reset', 'save']);
    const again = await service.reset({ criterionId: 'risk.high', scope: repoA }, me);
    expect(again.ok === false && again.reason).toBe('nothing-to-do');
  });

  it('keeps a history per scope: an override at one repo does not touch another’s count', async () => {
    const { service } = setup();
    ok(await service.disable({ criterionId: 'view.past-p75-wait', scope: repoA, fromVersion: 0 }, me));
    ok(await service.disable({ criterionId: 'view.past-p75-wait', scope: repoB, fromVersion: 0 }, me));
    expect((await service.versions('view.past-p75-wait', repoA, me)).length).toBe(1);
    expect((await service.versions('view.past-p75-wait', repoB, me)).length).toBe(1);
  });
});

describe('the limit', () => {
  it('refuses the 201st criterion at one scope, and still lets an existing one be saved', async () => {
    const { service } = setup();
    for (let i = 0; i < 200; i++) ok(await service.save({ criterion: custom(`c${i}`), scope: GLOBAL, fromVersion: 0 }, me));
    const over = await service.save({ criterion: custom('one-too-many'), scope: GLOBAL, fromVersion: 0 }, me);
    expect(over.ok === false && over.reason).toBe('limit');
    ok(await service.save({ criterion: { ...custom('c0'), label: 'still fine' }, scope: GLOBAL, fromVersion: 1 }, me));
  }, 30_000);
});

// F17 T019 (AC-F17-1.1): what an evaluation found is kept, so the panel can say a criterion has matched nothing for 30 days.
describe('observe and quiet', () => {
  const DAY = 86_400_000;
  const clockAt = () => {
    const c = { t: 1_000_000 };
    return { c, now: () => c.t };
  };

  it('says a criterion matches nothing once 30 days have passed without a match, and not before', async () => {
    const { c, now } = clockAt();
    const { service } = setup({ now });
    await service.observe({ scope: GLOBAL, results: [{ criterionId: 'view.past-p75-wait', version: 1, matched: false }, { criterionId: 'view.github', version: 1, matched: true }] }, me);
    expect([...(await service.quiet(GLOBAL, me)).keys()]).toEqual([]);
    c.t += (QUIET_DAYS - 1) * DAY;
    expect((await service.quiet(GLOBAL, me)).size).toBe(0);
    await service.observe({ scope: GLOBAL, results: [{ criterionId: 'view.github', version: 1, matched: true }] }, me);
    c.t += DAY;
    expect([...(await service.quiet(GLOBAL, me))]).toEqual([['view.past-p75-wait', 1_000_000]]);
  });

  it('counts from the last match, and a new match clears the note', async () => {
    const { c, now } = clockAt();
    const { service } = setup({ now });
    await service.observe({ scope: GLOBAL, results: [{ criterionId: 'view.past-p75-wait', version: 1, matched: true }] }, me);
    c.t += 40 * DAY;
    expect([...(await service.quiet(GLOBAL, me))]).toEqual([['view.past-p75-wait', 1_000_000]]);
    await service.observe({ scope: GLOBAL, results: [{ criterionId: 'view.past-p75-wait', version: 1, matched: true }] }, me);
    expect((await service.quiet(GLOBAL, me)).size).toBe(0);
  });

  it('says nothing about a criterion that was never judged, or at another scope', async () => {
    const { c, now } = clockAt();
    const { service } = setup({ now });
    await service.observe({ scope: GLOBAL, results: [{ criterionId: 'view.past-p75-wait', version: 1, matched: false }] }, me);
    c.t += 60 * DAY;
    expect((await service.quiet(repoA, me)).size).toBe(0);
    expect([...(await service.quiet(GLOBAL, me)).keys()]).not.toContain('view.github');
  });

  it('writes the same finding at most once an hour', async () => {
    const { c, now } = clockAt();
    const { service, db } = setup({ now });
    const miss = [{ criterionId: 'view.past-p75-wait', version: 1, matched: true }];
    await service.observe({ scope: GLOBAL, results: miss }, me);
    c.t += 60_000;
    await service.observe({ scope: GLOBAL, results: miss }, me);
    const last = () => (db.prepare('SELECT last_matched_at FROM criterion_seen').get() as { last_matched_at: number }).last_matched_at;
    expect(last()).toBe(1_000_000);
    c.t += 3_600_000;
    await service.observe({ scope: GLOBAL, results: miss }, me);
    expect(last()).toBe(1_000_000 + 60_000 + 3_600_000);
  });
});

describe('telling whoever kept the criteria that one changed (F04 T024)', () => {
  it('says so after each change that committed, and not after one that was refused', async () => {
    let changes = 0;
    const { service } = setup({ onChange: () => void (changes += 1) });
    ok(await service.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me));
    expect(changes).toBe(1);
    const stale = await service.save({ criterion: custom('tiny'), scope: GLOBAL, fromVersion: 0 }, me);
    expect(stale.ok).toBe(false);
    const refused = await service.save({ criterion: { ...custom('bad'), when: { fact: 'no.such.fact', op: 'eq', value: 1 } as Criterion['when'] }, scope: GLOBAL, fromVersion: 0 }, me);
    expect(refused.ok).toBe(false);
    expect(changes).toBe(1);
    ok(await service.disable({ criterionId: 'view.custom.tiny', scope: GLOBAL, fromVersion: 1 }, me));
    expect(changes).toBe(2);
  });
});
