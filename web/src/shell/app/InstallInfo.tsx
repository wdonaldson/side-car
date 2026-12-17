import { useCallback, useEffect, useState } from 'react';
import { ApiError, type ApiClient, type SchemaInfo, type VersionResponse } from '@prdash/shared';
import { Tag } from '../../ui/index.js';
import { formatDay } from './format.js';

export type VersionLoad = { state: 'loading' } | { state: 'ready'; info: VersionResponse } | { state: 'failed'; message: string };

/** Reads `GET /api/v1/version` (About and Settings both show it). `retry` asks again. */
export function useVersion(api: ApiClient): [VersionLoad, () => void] {
  const [load, setLoad] = useState<VersionLoad>({ state: 'loading' });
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
  return [load, useCallback(() => setAttempt((n) => n + 1), [])];
}

/** What each state means for the user, and what to do about it (ADR-0020). Words, not colour alone. */
export function describeState(schema: SchemaInfo): { label: string; tone: 'success' | 'warning' | 'danger'; icon: 'check' | 'alert' | 'error'; detail: string } {
  if (schema.state === 'current') return { label: 'Current', tone: 'success', icon: 'check', detail: `The database is at schema ${schema.version}, the one this build expects.` };
  if (schema.state === 'migrations-pending') {
    return {
      label: 'Migrations pending',
      tone: 'warning',
      icon: 'alert',
      detail: `The database is at schema ${schema.version} and this build expects ${schema.known}. Run "prdash upgrade": it backs up first, then migrates.`,
    };
  }
  return {
    label: 'Newer than this build',
    tone: 'danger',
    icon: 'error',
    detail: `The database is at schema ${schema.version}, which this build (schema ${schema.known}) does not know${schema.lastOpenedBy === undefined ? '' : `; it was last opened by ${schema.lastOpenedBy}`}. This build will not open it. Install that version again, or run "prdash rollback".`,
  };
}

/** The database rows of "This install": the schema, where it stands, and what to do. */
export function DatabaseRows({ schema }: { schema: SchemaInfo | undefined }) {
  if (schema === undefined) {
    return (
      <>
        <dt>Database</dt>
        <dd>No database yet. It is created the first time the service starts.</dd>
      </>
    );
  }
  const s = describeState(schema);
  return (
    <>
      <dt>Database schema</dt>
      <dd>
        <span data-testid="schema-version">Schema {schema.version}</span>{' '}
        <Tag tone={s.tone} icon={s.icon}>
          {s.label}
        </Tag>
      </dd>
      <dt>Database state</dt>
      <dd data-testid="schema-detail">{s.detail}</dd>
    </>
  );
}

/** The latest migrations, newest first. */
export function MigrationList({ schema, headingId }: { schema: SchemaInfo | undefined; headingId: string }) {
  if (schema === undefined || schema.migrations.length === 0) return <p aria-labelledby={headingId}>No migrations are recorded yet.</p>;
  return (
    <ul aria-labelledby={headingId}>
      {schema.migrations.map((m) => (
        <li key={m.version}>
          Schema {m.version} ({m.section}), applied {formatDay(m.appliedAt)} by version {m.appVersion}
        </li>
      ))}
    </ul>
  );
}
