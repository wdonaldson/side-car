/**
 * A small typed client for the routes in `api.ts`. Each method sends the body the route's schema allows and returns
 * the response its schema promises, checked at run time; anything else is an `ApiError`. It uses the browser's
 * same-origin cookie, so it holds no token.
 */
import type { Static, TSchema } from '@sinclair/typebox';
import { TypeCompiler, type TypeCheck } from '@sinclair/typebox/compiler';
import { Value } from '@sinclair/typebox/value';
import { ErrorResponse, routes, type BodyOf, type QueryOf, type ResponseOf, type RouteDef } from './api.js';

/**
 * Checks a reply against its schema. A response is checked on every read, and the Full queue's has 500 rows, so the check is
 * compiled once per schema (several times faster than walking the schema each time). Where the browser forbids compiling code, or the
 * schema cannot be compiled, it falls back to the slower walk with the same answer.
 */
const compiled = new WeakMap<TSchema, TypeCheck<TSchema> | null>();
function conforms<S extends TSchema>(schema: S, value: unknown): value is Static<S> {
  let check = compiled.get(schema);
  if (check === undefined) {
    try {
      check = TypeCompiler.Compile(schema);
    } catch {
      check = null;
    }
    compiled.set(schema, check);
  }
  return check === null ? Value.Check(schema, value) : check.Check(value);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's error code, e.g. `action-id-expired`, or `bad-response` when the reply broke its schema. */
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ClientOptions {
  /** Defaults to the page's own origin. */
  readonly baseUrl?: string;
  /** Defaults to the global `fetch`; tests pass one that talks to an in-process server. */
  readonly fetch?: typeof fetch;
  /**
   * Called once, the first time any call answers 401 (the browser's session is not the service's current one, AC-F18-8.14). The
   * app shows one message and stops its live channel; nothing is retried. Not called for a network failure or any other status.
   */
  readonly onUnauthorized?: () => void;
}

export interface ApiClient {
  version(): Promise<ResponseOf<typeof routes.version>>;
  intent(body: BodyOf<typeof routes.intent>): Promise<ResponseOf<typeof routes.intent>>;
  sampleAction(body: BodyOf<typeof routes.sampleAction>): Promise<ResponseOf<typeof routes.sampleAction>>;
  /** The Full queue: one view's PRs ranked best first, with every view's count (AC-F02-1.1, 1.4, 3.1). Read-only. */
  queue(query?: QueryOf<typeof routes.queue>): Promise<ResponseOf<typeof routes.queue>>;
  /** The queue's settings, read and changed: whether drafts are listed (AC-F02-1.5). */
  queueSettings(): Promise<ResponseOf<typeof routes.queueSettings>>;
  setQueueSettings(body: BodyOf<typeof routes.setQueueSettings>): Promise<ResponseOf<typeof routes.setQueueSettings>>;
  /** Closed PRs the user took part in, newest first, with the filters of AC-F02-7.2. */
  history(query?: QueryOf<typeof routes.history>): Promise<ResponseOf<typeof routes.history>>;
  /** One closed PR, read-only: the user's comments and votes and the AI findings as they were. */
  historyEntry(query: QueryOf<typeof routes.historyEntry>): Promise<ResponseOf<typeof routes.historyEntry>>;
  /** The connected sources, each with its discovered tree and the access state of every node. */
  sources(): Promise<ResponseOf<typeof routes.sources>>;
  /** Validates the credential with one identity read and one discovery, then stores the source and its tree; nothing is stored when either fails. */
  addSource(body: BodyOf<typeof routes.addSource>): Promise<ResponseOf<typeof routes.addSource>>;
  rediscoverSource(body: BodyOf<typeof routes.rediscoverSource>): Promise<ResponseOf<typeof routes.rediscoverSource>>;
  /** Removes the source and everything cached under it. */
  removeSource(body: BodyOf<typeof routes.removeSource>): Promise<ResponseOf<typeof routes.removeSource>>;
  /** Tests the credential a source reads with: named checks (sign-in, what it may do, expiry, git), each with a phrase and what to do. */
  testSource(body: BodyOf<typeof routes.testSource>): Promise<ResponseOf<typeof routes.testSource>>;
  /** The credential references: where each token is kept (a path, a keychain item, a tool), with what the last test said. Never a token. */
  credentials(): Promise<ResponseOf<typeof routes.credentials>>;
  /** Adds a reference. No field takes a secret: a value that looks like one is refused, in words that do not repeat it. */
  createCredential(body: BodyOf<typeof routes.createCredential>): Promise<ResponseOf<typeof routes.createCredential>>;
  removeCredential(body: BodyOf<typeof routes.removeCredential>): Promise<ResponseOf<typeof routes.removeCredential>>;
  /** Excludes or includes one organisation, project or repository: nothing excluded is asked about, and its PRs leave every view. */
  setExclusion(body: BodyOf<typeof routes.setExclusion>): Promise<ResponseOf<typeof routes.setExclusion>>;
  /** Where each source's sync stands: what the Synced chip shows. */
  syncStatus(): Promise<ResponseOf<typeof routes.syncStatus>>;
  /** Why a screen may be empty: no source, the first sync, a source that is not delivering, or ready (F18 story 8). */
  dataState(): Promise<ResponseOf<typeof routes.dataState>>;
  /** Polls a source now, past active hours (every source when none is named). Joins a poll that is already running. */
  syncNow(body?: BodyOf<typeof routes.syncNow>): Promise<ResponseOf<typeof routes.syncNow>>;
  /** Who I am on each source, who is one person, the links the app suggests, and what each credential cannot do (F01 US6). */
  directory(): Promise<ResponseOf<typeof routes.directory>>;
  /** Says two accounts are one person. */
  linkAccounts(body: BodyOf<typeof routes.linkAccounts>): Promise<ResponseOf<typeof routes.linkAccounts>>;
  /** Says an account is not that person: it leaves them, and the app does not link them again by itself. */
  unlinkAccount(body: BodyOf<typeof routes.unlinkAccount>): Promise<ResponseOf<typeof routes.unlinkAccount>>;
  /** The criteria in force at a scope (Global when none is given): views, urgency, auto-review, risk tiers and the rest (F17). */
  criteria(query?: QueryOf<typeof routes.criteria>): Promise<ResponseOf<typeof routes.criteria>>;
  /** One criterion with each layer's value. */
  criterion(query: QueryOf<typeof routes.criterion>): Promise<ResponseOf<typeof routes.criterion>>;
  criterionVersions(query: QueryOf<typeof routes.criterionVersions>): Promise<ResponseOf<typeof routes.criterionVersions>>;
  /** Saves a criterion at a scope; answers the new version or why not, naming the floor that refused it. */
  saveCriterion(body: BodyOf<typeof routes.saveCriterion>): Promise<ResponseOf<typeof routes.saveCriterion>>;
  copyCriterion(body: BodyOf<typeof routes.copyCriterion>): Promise<ResponseOf<typeof routes.copyCriterion>>;
  disableCriterion(body: BodyOf<typeof routes.disableCriterion>): Promise<ResponseOf<typeof routes.disableCriterion>>;
  deleteCriterion(body: BodyOf<typeof routes.deleteCriterion>): Promise<ResponseOf<typeof routes.deleteCriterion>>;
  resetCriterion(body: BodyOf<typeof routes.resetCriterion>): Promise<ResponseOf<typeof routes.resetCriterion>>;
  restoreCriterion(body: BodyOf<typeof routes.restoreCriterion>): Promise<ResponseOf<typeof routes.restoreCriterion>>;
  criteriaFacts(): Promise<ResponseOf<typeof routes.criteriaFacts>>;
  criteriaFloors(): Promise<ResponseOf<typeof routes.criteriaFloors>>;
  criteriaPreview(body: BodyOf<typeof routes.criteriaPreview>): Promise<ResponseOf<typeof routes.criteriaPreview>>;
  criteriaExplain(query: QueryOf<typeof routes.criteriaExplain>): Promise<ResponseOf<typeof routes.criteriaExplain>>;
  criteriaViews(query?: QueryOf<typeof routes.criteriaViews>): Promise<ResponseOf<typeof routes.criteriaViews>>;
  /** Focus: Critical, the five reasons and Other, with the count (F03 AC-F03-1.1). Read-only. */
  focus(query?: QueryOf<typeof routes.focus>): Promise<ResponseOf<typeof routes.focus>>;
  /** The number on the Focus tab. */
  focusCount(): Promise<ResponseOf<typeof routes.focusCount>>;
  /** "Why is this here?" for one PR. */
  focusWhy(query: QueryOf<typeof routes.focusWhy>): Promise<ResponseOf<typeof routes.focusWhy>>;
  focusSnooze(body: BodyOf<typeof routes.focusSnooze>): Promise<ResponseOf<typeof routes.focusSnooze>>;
  focusUnsnooze(body: BodyOf<typeof routes.focusUnsnooze>): Promise<ResponseOf<typeof routes.focusUnsnooze>>;
  focusHide(body: BodyOf<typeof routes.focusHide>): Promise<ResponseOf<typeof routes.focusHide>>;
  focusUnhide(body: BodyOf<typeof routes.focusUnhide>): Promise<ResponseOf<typeof routes.focusUnhide>>;
  focusAddFollowUp(body: BodyOf<typeof routes.focusAddFollowUp>): Promise<ResponseOf<typeof routes.focusAddFollowUp>>;
  focusDoneFollowUp(body: BodyOf<typeof routes.focusDoneFollowUp>): Promise<ResponseOf<typeof routes.focusDoneFollowUp>>;
  focusAway(body: BodyOf<typeof routes.focusAway>): Promise<ResponseOf<typeof routes.focusAway>>;
  focusAwayBackup(body: BodyOf<typeof routes.focusAwayBackup>): Promise<ResponseOf<typeof routes.focusAwayBackup>>;
  focusBack(body?: BodyOf<typeof routes.focusBack>): Promise<ResponseOf<typeof routes.focusBack>>;
}

export function createApiClient(options: ClientOptions = {}): ApiClient {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = options.baseUrl ?? '';
  let told = false;

  async function call<R extends RouteDef>(def: R, body?: BodyOf<R>, query?: QueryOf<R>): Promise<ResponseOf<R>> {
    const init: RequestInit = { method: def.method, credentials: 'same-origin' };
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries((query ?? {}) as Record<string, string | undefined>)) if (v !== undefined && v !== '') search.set(k, v);
    const url = search.size === 0 ? def.path : `${def.path}?${search.toString()}`;
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    const res = await doFetch(`${base}${url}`, init);
    // The service refuses a request with no valid session in plain text, so this is read before the body: it is a lost session, not a bad reply.
    if (res.status === 401) {
      if (!told) {
        told = true;
        options.onUnauthorized?.();
      }
      throw new ApiError(401, 'unauthorized', `${def.method} ${def.path}: this page is no longer signed in`);
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text === '' ? undefined : JSON.parse(text);
    } catch {
      throw new ApiError(res.status, 'bad-response', `${def.method} ${def.path}: the reply is not JSON`);
    }
    if (!res.ok) {
      const err = conforms(ErrorResponse, json) ? json : undefined;
      throw new ApiError(res.status, err?.error ?? 'error', err?.detail ?? `${def.method} ${def.path} answered ${res.status}`);
    }
    if (!conforms(def.response, json)) {
      throw new ApiError(res.status, 'bad-response', `${def.method} ${def.path}: the reply does not match its schema`);
    }
    return json as ResponseOf<R>;
  }

  return {
    version: () => call(routes.version),
    intent: (body) => call(routes.intent, body),
    sampleAction: (body) => call(routes.sampleAction, body),
    queue: (query) => call(routes.queue, undefined, query),
    queueSettings: () => call(routes.queueSettings),
    setQueueSettings: (body) => call(routes.setQueueSettings, body),
    history: (query) => call(routes.history, undefined, query),
    historyEntry: (query) => call(routes.historyEntry, undefined, query),
    sources: () => call(routes.sources),
    addSource: (body) => call(routes.addSource, body),
    rediscoverSource: (body) => call(routes.rediscoverSource, body),
    removeSource: (body) => call(routes.removeSource, body),
    testSource: (body) => call(routes.testSource, body),
    credentials: () => call(routes.credentials),
    createCredential: (body) => call(routes.createCredential, body),
    removeCredential: (body) => call(routes.removeCredential, body),
    setExclusion: (body) => call(routes.setExclusion, body),
    syncStatus: () => call(routes.syncStatus),
    dataState: () => call(routes.dataState),
    syncNow: (body = {}) => call(routes.syncNow, body),
    directory: () => call(routes.directory),
    linkAccounts: (body) => call(routes.linkAccounts, body),
    unlinkAccount: (body) => call(routes.unlinkAccount, body),
    criteria: (query = {}) => call(routes.criteria, undefined, query),
    criterion: (query) => call(routes.criterion, undefined, query),
    criterionVersions: (query) => call(routes.criterionVersions, undefined, query),
    saveCriterion: (body) => call(routes.saveCriterion, body),
    copyCriterion: (body) => call(routes.copyCriterion, body),
    disableCriterion: (body) => call(routes.disableCriterion, body),
    deleteCriterion: (body) => call(routes.deleteCriterion, body),
    resetCriterion: (body) => call(routes.resetCriterion, body),
    restoreCriterion: (body) => call(routes.restoreCriterion, body),
    criteriaFacts: () => call(routes.criteriaFacts),
    criteriaFloors: () => call(routes.criteriaFloors),
    criteriaPreview: (body) => call(routes.criteriaPreview, body),
    criteriaExplain: (query) => call(routes.criteriaExplain, undefined, query),
    criteriaViews: (query = {}) => call(routes.criteriaViews, undefined, query),
    focus: (query = {}) => call(routes.focus, undefined, query),
    focusCount: () => call(routes.focusCount),
    focusWhy: (query) => call(routes.focusWhy, undefined, query),
    focusSnooze: (body) => call(routes.focusSnooze, body),
    focusUnsnooze: (body) => call(routes.focusUnsnooze, body),
    focusHide: (body) => call(routes.focusHide, body),
    focusUnhide: (body) => call(routes.focusUnhide, body),
    focusAddFollowUp: (body) => call(routes.focusAddFollowUp, body),
    focusDoneFollowUp: (body) => call(routes.focusDoneFollowUp, body),
    focusAway: (body) => call(routes.focusAway, body),
    focusAwayBackup: (body) => call(routes.focusAwayBackup, body),
    focusBack: (body = {}) => call(routes.focusBack, body),
  };
}
