// The `keychain` kind: a token kept in the operating system's keychain (F12 T007, plan D4, ADR-0005). The app only reads: it
// asks `security` (macOS) or `secret-tool` (Linux) for an item, at each call, into a `Secret`. The OS shows its own prompt the
// first time; the app never writes to a keychain and never takes a value from the user to put there (AC-F12-1.2). To create an
// item the user runs a command in their own terminal, and the panel shows that command as text to copy.

import { Secret } from '@prdash/core';
import { CredentialUnavailable } from '../domain/errors.js';
import type { RunTool } from './run-tool.js';

/** A keychain item: the service it is filed under and, optionally, the account. */
export interface KeychainItem {
  service: string;
  account?: string;
}

/** Reads one item. Throws `CredentialUnavailable` when it cannot. `name` is what the user calls the credential. */
export interface KeychainPort {
  read(item: KeychainItem, name: string): Promise<Secret>;
}

export interface KeychainOptions {
  platform: NodeJS.Platform;
  run: RunTool;
}

/** `security` exits 44 when the item does not exist (errSecItemNotFound). */
const SECURITY_NOT_FOUND = 44;

/** The keychain this system has, read through `run-tool`. A system with none (Windows) says so when asked. */
export function createKeychain(options: KeychainOptions): KeychainPort {
  const { platform, run } = options;
  return {
    async read(item, name) {
      if (platform !== 'darwin' && platform !== 'linux') throw new CredentialUnavailable('tool-missing', name, 'The keychain is not supported on this system.');
      const mac = platform === 'darwin';
      const result = await run({
        tool: mac ? 'security' : 'secret-tool',
        args: mac
          ? ['find-generic-password', '-s', item.service, ...(item.account === undefined ? [] : ['-a', item.account]), '-w']
          : ['lookup', 'service', item.service, ...(item.account === undefined ? [] : ['account', item.account])],
        timeoutMs: 60_000, // the OS may be waiting for the user to answer its prompt
        maxOutputBytes: 16 * 1024,
      });
      if (result.outcome === 'not-found') {
        throw new CredentialUnavailable('tool-missing', name, mac ? 'The "security" program was not found.' : 'Install "secret-tool" (the libsecret-tools package).');
      }
      if (result.outcome === 'timed-out' || result.outcome === 'output-too-long') throw new CredentialUnavailable('timed-out', name);
      const value = result.ok ? result.stdout.toString('utf8').split(/\r?\n/)[0]?.trim() : undefined;
      if (value !== undefined && value !== '') return new Secret(value);
      // `secret-tool lookup` finds nothing by exiting 1 with no output; `security` says so with its own code.
      const missing = mac ? result.code === SECURITY_NOT_FOUND : result.code === 1 || (result.ok && value === '');
      throw new CredentialUnavailable(missing ? 'item-missing' : 'keychain-denied', name);
    },
  };
}

/** A keychain for tests: the items it holds, and a record of every item that was asked for. */
export interface FakeKeychain extends KeychainPort {
  readonly asked: KeychainItem[];
}

export function createFakeKeychain(items: ReadonlyArray<{ item: KeychainItem; value: string }>, options: { denied?: boolean } = {}): FakeKeychain {
  const asked: KeychainItem[] = [];
  return {
    asked,
    read(item, name) {
      asked.push({ ...item });
      if (options.denied === true) return Promise.reject(new CredentialUnavailable('keychain-denied', name));
      const found = items.find((i) => i.item.service === item.service && (item.account === undefined || i.item.account === item.account));
      return found === undefined ? Promise.reject(new CredentialUnavailable('item-missing', name)) : Promise.resolve(new Secret(found.value));
    },
  };
}

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * The command a user can run in their own terminal to put a token in the keychain: a piece of text for the panel to show and
 * copy. The app never runs it. It has no place for the token: the tool asks for it at its own prompt, so the value never
 * passes through this app, a command line or a shell history.
 */
export function keychainCreateCommand(platform: NodeJS.Platform, item: KeychainItem): string {
  if (platform === 'darwin') return `security add-generic-password -s ${quote(item.service)} -a ${item.account === undefined ? '"$USER"' : quote(item.account)} -w`;
  const attributes = ['service', quote(item.service), ...(item.account === undefined ? [] : ['account', quote(item.account)])];
  return `secret-tool store --label=${quote(item.service)} ${attributes.join(' ')}`;
}
