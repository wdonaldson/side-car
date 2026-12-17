import type { CredentialView } from '@prdash/shared';

type Kind = CredentialView['kind'];
type Purpose = CredentialView['purpose'];
type Result = NonNullable<NonNullable<CredentialView['status']>['lastResult']>;
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const KIND_NAME: Readonly<Record<Kind, string>> = {
  file: 'A token file',
  keychain: 'A keychain item',
  'cli-login': 'A command-line login',
  'ssh-key': 'An SSH key file',
  'ssh-agent': 'The SSH agent',
  'api-token': 'The platform token, over HTTPS',
  'github-app': 'A GitHub App',
};

/** The kinds the add flow offers, by what the credential is for. The GitHub App is not offered in this version. */
export const OFFERED_KINDS: Readonly<Record<Purpose, readonly Kind[]>> = {
  api: ['file', 'cli-login', 'keychain'],
  git: ['api-token', 'ssh-key', 'ssh-agent'],
};

export const PURPOSE_NAME: Readonly<Record<Purpose, string>> = { api: 'Platform API', git: 'Git' };

export const HOLDER_NAME: Readonly<Record<CredentialView['holder'], string>> = { personal: 'Yours', service: 'A service account', shared: 'Shared by a team' };

export const RESULT_TEXT: Readonly<Record<Result, { text: string; tone: Tone }>> = {
  ok: { text: 'Works', tone: 'success' },
  unavailable: { text: 'Cannot be read', tone: 'danger' },
  rejected: { text: 'Rejected', tone: 'danger' },
  'sso-required': { text: 'Needs SSO authorisation', tone: 'warning' },
  'no-access': { text: 'Cannot read here', tone: 'warning' },
  unreachable: { text: 'Platform not reachable', tone: 'warning' },
  'git-failed': { text: 'Git cannot read', tone: 'danger' },
};

/** What to do about a failed result, shown beside the last test when the checks of that test are no longer on the page. */
export const RESULT_ACTION: Readonly<Partial<Record<Result, string>>> = {
  rejected: 'Renew the token, update where it is kept, then Test again.',
  'sso-required': 'Authorise the token for the organisation in your account settings, then Test again.',
  'no-access': 'Ask for access, or exclude it from the source, then Test again.',
  unreachable: 'Check the network and the address, then Test again.',
};

export const DAY = 86_400_000;

/** The last part of a path, which is all a fix names (`chmod 600 github-token`): never the folder it is in. */
export const fileNameOf = (locator: string): string => locator.replace(/\/+$/, '').split('/').pop() ?? locator;

/** "just now", "5 minutes ago", "1 hour ago", "2 days ago" for a time in the past. */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  const unit = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return unit(Math.round(s / 60), 'minute');
  if (s < 86_400) return unit(Math.round(s / 3600), 'hour');
  return unit(Math.round(s / 86_400), 'day');
}

export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Days until a date, as words a person acts on. A date already past says so. */
export function expiryText(at: number, now: number): { text: string; tone: Tone } {
  const days = Math.ceil((at - now) / DAY);
  if (days <= 0) return { text: `Expired on ${dayOf(at)}`, tone: 'danger' };
  if (days <= 14) return { text: `Expires in ${days} ${days === 1 ? 'day' : 'days'} (${dayOf(at)})`, tone: 'warning' };
  return { text: `Expires on ${dayOf(at)}`, tone: 'neutral' };
}

/** The page id of a credential's row, so another panel can take the person to it (the URL hash belongs to the app's own navigation). */
export const credentialElementId = (id: string): string => `credential-${id}`;

/** Takes the person to a credential's row in Settings → Credentials: scrolls it into view and moves focus there. Does nothing if it is not on the page. */
export function showCredential(id: string): void {
  const row = document.getElementById(credentialElementId(id));
  if (row === null) return;
  row.scrollIntoView({ block: 'center' });
  row.focus();
}

export interface CredentialWarning {
  credentialId: string;
  tone: 'warning' | 'danger';
  text: string;
}

/**
 * What a source's card says about the credentials kept for it (AC-F12-4.1, AC-F12-4.2): a file others can read, a credential that ends
 * within 14 days or already has. Each names the credential by its name, never its path. The platform's date wins over the recorded one.
 */
export function warningsFor(credentials: readonly CredentialView[], sourceId: string, now: number): CredentialWarning[] {
  const out: CredentialWarning[] = [];
  for (const c of credentials) {
    if (c.scopeRef !== sourceId && !c.scopeRef.startsWith(`${sourceId}/`)) continue;
    const perms = c.status?.permsWarning;
    if (perms !== undefined) {
      const mode = c.status?.permsMode === undefined ? '' : ` (mode ${c.status.permsMode})`;
      out.push({ credentialId: c.id, tone: 'warning', text: `The file behind ${c.name} can be read by ${perms === 'world-readable' ? 'anyone on this computer' : 'others in your group'}${mode}.` });
    }
    const at = c.status?.expiresAt ?? c.expiresAt;
    if (at !== undefined) {
      const found = expiryText(at, now);
      if (found.tone !== 'neutral') out.push({ credentialId: c.id, tone: found.tone === 'danger' ? 'danger' : 'warning', text: `${c.name}: ${found.text}.` });
    }
  }
  return out;
}

/**
 * The scope a credential is kept for, from what a person types for a source that is not added yet. It is the key the service gives
 * the source once it is added (`gh:<host>`, `ado:dev.azure.com/<organisation>`), so a credential made first is found by the source made after.
 */
export function scopeRefFor(platform: 'github' | 'ado', edition: string, typed: string): string | undefined {
  const bare = typed.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '');
  if (platform === 'github') {
    if (edition === 'github.com') return 'gh:github.com';
    const host = bare.split('/')[0]?.toLowerCase() ?? '';
    return host === '' ? undefined : `gh:${host}`;
  }
  const [host = '', org = ''] = bare.split('/');
  return host === '' || org === '' ? undefined : `ado:${host.toLowerCase()}/${org}`;
}

/** A time of day in the person's own time zone, such as "10:05 AM". */
export const localTime = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The server words a rate limit with a time in UTC; the panel shows it in the person's own time. */
export function inLocalTime(phrase: string, retryAt: number | undefined): string {
  if (retryAt === undefined) return phrase;
  return phrase.replace(/ It allows more at \d\d:\d\d UTC\./, ` It allows more at ${localTime(retryAt)}.`);
}
