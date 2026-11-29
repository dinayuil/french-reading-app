import type { StudyBackup } from '../data/backup';
import type { NativeHttpRequest, NativeHttpResponse } from '../../platform/http';
import {
  applyBackup,
  createBackup,
  haveSameSyncedLearningData,
  isCurrentBackupPayload,
  mergeBackups,
  parseBackup,
} from '../data/backup';
import { nativeHttpRequest, supportsWebDav } from '../../platform/http';
import { readJSON, writeJSON } from '../../lib/storage';

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
}

export interface WebDavSettings {
  url: string;
  username: string;
}

export interface WebDavSyncOptions {
  /**
   * Automatic foreground syncs skip the conditional PUT when the remote
   * already holds the merged learning data. Manual syncs keep the default.
   */
  skipUnchangedWrite?: boolean;
}

export type WebDavErrorCode =
  | 'nativeOnly'
  | 'invalidUrl'
  | 'auth'
  | 'readForbidden'
  | 'directoryForbidden'
  | 'writeForbidden'
  | 'network'
  | 'invalidRemote'
  | 'unsupportedServer'
  | 'conflict'
  | 'remoteMissingDirectory'
  | 'storage';

const ERROR_MESSAGES: Record<WebDavErrorCode, string> = {
  nativeOnly: 'WebDAV sync is only available in the native app.',
  invalidUrl: 'The WebDAV URL must be an HTTP or HTTPS directory without credentials, a query or a fragment.',
  auth: 'WebDAV authentication failed.',
  readForbidden: 'The WebDAV server refused to read the backup file.',
  directoryForbidden: 'The WebDAV server refused to create the sync folder.',
  writeForbidden: 'The WebDAV server refused to write the backup file.',
  network: 'The WebDAV server could not be reached.',
  invalidRemote: 'The remote WebDAV backup is not a valid study backup.',
  unsupportedServer: 'The WebDAV server does not support safe conditional updates.',
  conflict: 'The remote backup changed repeatedly; nothing was overwritten.',
  remoteMissingDirectory: 'The WebDAV directory does not exist.',
  storage: 'Local study data could not be saved.',
};

export class WebDavError extends Error {
  readonly code: WebDavErrorCode;

  constructor(code: WebDavErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = 'WebDavError';
    this.code = code;
  }
}

export interface WebDavDeps {
  isNativeApp: () => boolean;
  nativeHttpRequest: (request: NativeHttpRequest) => Promise<NativeHttpResponse>;
  createBackup: () => StudyBackup;
  parseBackup: (input: string | unknown) => StudyBackup;
  mergeBackups: (local: StudyBackup, remote: StudyBackup) => StudyBackup;
  applyBackup: (backup: StudyBackup, mode: 'merge' | 'replace') => void;
}

export const WEBDAV_DIRECTORY_NAME = 'french-reading';
export const WEBDAV_FILE_NAME = 'french-reading-progress.json';

const WEBDAV_SETTINGS_KEY = 'webdav-settings';
export const WEBDAV_SETTINGS_STORAGE_KEY = `frp:${WEBDAV_SETTINGS_KEY}`;

const MAX_CONFLICT_RETRIES = 2;

interface RemoteBackup {
  backup: StudyBackup;
  etag: string;
  /** The raw payload was already written with the current schema. */
  isCurrentVersion: boolean;
}

interface WebDavUrls {
  /** App-owned child directory; always slash-terminated for MKCOL. */
  directoryUrl: string;
  fileUrl: string;
}

function buildWebDavUrls(rawUrl: string): WebDavUrls {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new WebDavError('invalidUrl');
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.href.includes('?') ||
    url.href.includes('#')
  ) {
    throw new WebDavError('invalidUrl');
  }

  const parentPath = url.pathname.replace(/\/+$/, '');
  const directoryPath = `${parentPath}/${WEBDAV_DIRECTORY_NAME}/`;
  url.pathname = directoryPath;
  const directoryUrl = url.toString();
  url.pathname = `${directoryPath}${WEBDAV_FILE_NAME}`;
  return { directoryUrl, fileUrl: url.toString() };
}

function basicAuthorization(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === 'string') return value;
  }
  return undefined;
}

function requireStrongETag(headers: Record<string, string> | undefined): string {
  const raw = headerValue(headers, 'etag');
  if (raw === undefined) throw new WebDavError('unsupportedServer');

  const etag = raw.trim();
  if (
    etag === '' ||
    /^w\//i.test(etag) ||
    !etag.startsWith('"') ||
    !etag.endsWith('"')
  ) {
    throw new WebDavError('unsupportedServer');
  }
  return etag;
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

async function send(
  deps: WebDavDeps,
  request: NativeHttpRequest,
): Promise<NativeHttpResponse> {
  try {
    return await deps.nativeHttpRequest(request);
  } catch (error) {
    if (error instanceof WebDavError) throw error;
    throw new WebDavError('network');
  }
}

async function readRemote(
  fileUrl: string,
  headers: Record<string, string>,
  deps: WebDavDeps,
  checkCurrentVersion: boolean,
): Promise<RemoteBackup | null> {
  const response = await send(deps, {
    url: fileUrl,
    method: 'GET',
    headers,
  });

  if (response.status === 404) return null;
  if (response.status === 401) throw new WebDavError('auth');
  if (response.status === 403) throw new WebDavError('readForbidden');
  if (response.status === 405 || response.status === 501) {
    throw new WebDavError('unsupportedServer');
  }
  if (response.status !== 200) throw new WebDavError('network');

  const etag = requireStrongETag(response.headers);
  try {
    return {
      backup: deps.parseBackup(response.data),
      etag,
      isCurrentVersion:
        checkCurrentVersion && isCurrentBackupPayload(response.data),
    };
  } catch {
    throw new WebDavError('invalidRemote');
  }
}

function createLocalBackup(deps: WebDavDeps): StudyBackup {
  try {
    return deps.createBackup();
  } catch {
    throw new WebDavError('storage');
  }
}

function mergeLocalBackup(deps: WebDavDeps, remote: StudyBackup): StudyBackup {
  const local = createLocalBackup(deps);
  try {
    return deps.mergeBackups(local, remote);
  } catch {
    throw new WebDavError('invalidRemote');
  }
}

function serializeBackup(backup: StudyBackup): string {
  try {
    return JSON.stringify(backup);
  } catch {
    throw new WebDavError('storage');
  }
}

function applyLocalBackup(deps: WebDavDeps, backup: StudyBackup): void {
  try {
    deps.applyBackup(backup, 'merge');
  } catch {
    throw new WebDavError('storage');
  }
}

async function putRemote(
  fileUrl: string,
  payload: string,
  headers: Record<string, string>,
  deps: WebDavDeps,
): Promise<number> {
  const response = await send(deps, {
    url: fileUrl,
    method: 'PUT',
    headers: {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
    },
    data: payload,
  });
  return response.status;
}

/**
 * Create the app-owned child directory with a bodyless MKCOL. A successful
 * response, or 405 for a directory that already exists, clears the way for the
 * conditional create PUT. A 403 or 501 is deferred: some servers deny MKCOL or
 * lack it entirely while the directory already exists and is writable, so the
 * following create PUT decides whether the sync can proceed. The returned error
 * is surfaced when that PUT proves the directory is unusable.
 */
async function createDirectory(
  directoryUrl: string,
  authorization: string,
  deps: WebDavDeps,
): Promise<WebDavError | null> {
  const response = await send(deps, {
    url: directoryUrl,
    method: 'MKCOL',
    headers: { Authorization: authorization },
  });

  if (isSuccess(response.status) || response.status === 405) return null;
  if (response.status === 401) throw new WebDavError('auth');
  if (response.status === 403) return new WebDavError('directoryForbidden');
  if (response.status === 404 || response.status === 409) {
    throw new WebDavError('remoteMissingDirectory');
  }
  if (response.status === 501) return new WebDavError('unsupportedServer');
  throw new WebDavError('network');
}

/**
 * Protocol core with injectable platform/storage ports. `syncWebDav` below wires
 * the real Task 1/2 implementations; this export exists so the WebDAV protocol
 * can be tested without the native runtime or real learner data.
 */
export async function syncWebDavWithDeps(
  config: WebDavConfig,
  deps: WebDavDeps,
  options: WebDavSyncOptions = {},
): Promise<{ syncedAt: string }> {
  if (!deps.isNativeApp()) throw new WebDavError('nativeOnly');

  const urls = buildWebDavUrls(config.url);
  const authorization = basicAuthorization(config.username, config.password);
  const getHeaders = {
    Authorization: authorization,
    Accept: 'application/json',
  };
  let conflictRetries = 0;
  let directoryAttempted = false;
  let deferredDirectoryError: WebDavError | null = null;

  for (;;) {
    const remote = await readRemote(
      urls.fileUrl,
      getHeaders,
      deps,
      options.skipUnchangedWrite === true,
    );

    if (remote) {
      const merged = mergeLocalBackup(deps, remote.backup);

      // Automatic syncs read and merge even when nothing changed locally, but
      // leave an already-current remote file untouched.
      if (
        options.skipUnchangedWrite &&
        remote.isCurrentVersion &&
        haveSameSyncedLearningData(remote.backup, merged)
      ) {
        applyLocalBackup(deps, merged);
        return { syncedAt: new Date().toISOString() };
      }

      const status = await putRemote(
        urls.fileUrl,
        serializeBackup(merged),
        {
          Authorization: authorization,
          'If-Match': remote.etag,
        },
        deps,
      );

      if (isSuccess(status)) {
        applyLocalBackup(deps, merged);
        return { syncedAt: new Date().toISOString() };
      }
      if (status === 401) throw new WebDavError('auth');
      if (status === 403) throw new WebDavError('writeForbidden');
      if (status === 405 || status === 501) {
        throw new WebDavError('unsupportedServer');
      }
      if (status === 404 || status === 409 || status === 412) {
        if (conflictRetries >= MAX_CONFLICT_RETRIES) {
          throw new WebDavError('conflict');
        }
        conflictRetries += 1;
        continue;
      }
      throw new WebDavError('network');
    }

    const local = createLocalBackup(deps);
    if (!directoryAttempted) {
      directoryAttempted = true;
      deferredDirectoryError = await createDirectory(
        urls.directoryUrl,
        authorization,
        deps,
      );
    }
    const status = await putRemote(
      urls.fileUrl,
      serializeBackup(local),
      {
        Authorization: authorization,
        'If-None-Match': '*',
      },
      deps,
    );

    if (isSuccess(status)) {
      applyLocalBackup(deps, local);
      return { syncedAt: new Date().toISOString() };
    }
    if (status === 401) throw new WebDavError('auth');
    if (status === 403) {
      if (deferredDirectoryError?.code === 'directoryForbidden') {
        throw deferredDirectoryError;
      }
      throw new WebDavError('writeForbidden');
    }
    if (status === 405 || status === 501) {
      throw new WebDavError('unsupportedServer');
    }
    if (status === 404 || status === 409) {
      if (deferredDirectoryError) throw deferredDirectoryError;
      if (conflictRetries >= MAX_CONFLICT_RETRIES) {
        throw new WebDavError('remoteMissingDirectory');
      }
      conflictRetries += 1;
      continue;
    }
    if (status === 412) {
      if (conflictRetries >= MAX_CONFLICT_RETRIES) {
        throw new WebDavError('conflict');
      }
      conflictRetries += 1;
      continue;
    }
    throw new WebDavError('network');
  }
}

export async function syncWebDav(
  config: WebDavConfig,
  options: WebDavSyncOptions = {},
): Promise<{ syncedAt: string }> {
  return syncWebDavWithDeps(
    config,
    {
      isNativeApp: supportsWebDav,
      nativeHttpRequest,
      createBackup,
      parseBackup,
      mergeBackups,
      // A remote merge is announced by this sync's caller, never by the
      // local-write subscription that would refresh views.
      applyBackup: (backup, mode) =>
        applyBackup(backup, mode, { source: 'sync' }),
    },
    options,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function loadWebDavSettings(): WebDavSettings {
  const stored = readJSON<unknown>(WEBDAV_SETTINGS_KEY, {});
  if (!isRecord(stored)) return { url: '', username: '' };

  return {
    url: typeof stored.url === 'string' ? stored.url : '',
    username: typeof stored.username === 'string' ? stored.username : '',
  };
}

export function saveWebDavSettings(settings: WebDavSettings): void {
  // Only the allow-listed fields are persisted; callers may pass extra runtime
  // fields (notably a password) and they are deliberately dropped.
  writeJSON(WEBDAV_SETTINGS_KEY, {
    url: typeof settings.url === 'string' ? settings.url : '',
    username: typeof settings.username === 'string' ? settings.username : '',
  });
}
