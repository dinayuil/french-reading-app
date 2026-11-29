import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyBackup } from '../data/backup';
import type { NativeHttpRequest, NativeHttpResponse } from '../../platform/http';

const port = vi.hoisted(() => ({
  supportsWebDav: vi.fn(),
  nativeHttpRequest: vi.fn(),
  createBackup: vi.fn(),
  parseBackup: vi.fn(),
  mergeBackups: vi.fn(),
  applyBackup: vi.fn(),
  isCurrentBackupPayload: vi.fn(),
  haveSameSyncedLearningData: vi.fn(),
}));

vi.mock('../../platform/http', () => ({
  nativeHttpRequest: port.nativeHttpRequest,
  supportsWebDav: port.supportsWebDav,
}));

vi.mock('../data/backup', () => ({
  createBackup: port.createBackup,
  parseBackup: port.parseBackup,
  mergeBackups: port.mergeBackups,
  applyBackup: port.applyBackup,
  isCurrentBackupPayload: port.isCurrentBackupPayload,
  haveSameSyncedLearningData: port.haveSameSyncedLearningData,
}));

import { syncWebDav, type WebDavConfig } from './webdav';

const CONFIG: WebDavConfig = {
  url: 'https://dav.example.com/books',
  username: 'reader',
  password: 'session-password',
};

function backup(marker: string): StudyBackup {
  return { marker } as unknown as StudyBackup;
}

function response(status: number): NativeHttpResponse {
  return { status, headers: {}, data: '' };
}

describe('syncWebDav', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the native gate in front of the platform HTTP call', async () => {
    port.supportsWebDav.mockReturnValue(false);

    await expect(syncWebDav(CONFIG)).rejects.toMatchObject({
      code: 'nativeOnly',
    });
    expect(port.nativeHttpRequest).not.toHaveBeenCalled();
  });

  it('wires the platform and data modules for a first sync', async () => {
    const local = backup('local');
    port.supportsWebDav.mockReturnValue(true);
    port.createBackup.mockReturnValue(local);
    port.nativeHttpRequest
      .mockResolvedValueOnce(response(404))
      .mockResolvedValueOnce(response(405))
      .mockResolvedValueOnce(response(201));

    await expect(syncWebDav(CONFIG)).resolves.toMatchObject({
      syncedAt: expect.any(String),
    });

    expect(port.nativeHttpRequest).toHaveBeenCalledTimes(3);
    expect(port.createBackup).toHaveBeenCalledTimes(1);
    const newFileGet = port.nativeHttpRequest.mock.calls[0][0] as NativeHttpRequest;
    expect(newFileGet.url).toBe(
      'https://dav.example.com/books/french-reading/french-reading-progress.json',
    );
    expect(newFileGet.method).toBe('GET');
    const mkcol = port.nativeHttpRequest.mock.calls[1][0] as NativeHttpRequest;
    expect(mkcol.url).toBe(
      'https://dav.example.com/books/french-reading/',
    );
    expect(mkcol.method).toBe('MKCOL');
    const put = port.nativeHttpRequest.mock.calls[2][0] as NativeHttpRequest;
    expect(put.url).toBe(
      'https://dav.example.com/books/french-reading/french-reading-progress.json',
    );
    expect(put.method).toBe('PUT');
    expect(JSON.parse(put.data as string)).toEqual(local);
    expect(port.applyBackup).toHaveBeenCalledWith(local, 'merge', {
      source: 'sync',
    });
  });

  it('does not inspect the raw schema during a manual sync', async () => {
    const local = backup('local');
    const remote = backup('remote');
    const merged = backup('merged');
    port.supportsWebDav.mockReturnValue(true);
    port.createBackup.mockReturnValue(local);
    port.parseBackup.mockReturnValue(remote);
    port.mergeBackups.mockReturnValue(merged);
    port.nativeHttpRequest
      .mockResolvedValueOnce({
        status: 200,
        headers: { ETag: '"v1"' },
        data: '{}',
      })
      .mockResolvedValueOnce(response(204));

    await syncWebDav(CONFIG);

    expect(port.nativeHttpRequest).toHaveBeenCalledTimes(2);
    expect(port.isCurrentBackupPayload).not.toHaveBeenCalled();
    expect(port.haveSameSyncedLearningData).not.toHaveBeenCalled();
  });

  it('wires automatic sync to the sync source and skips an unchanged write', async () => {
    const local = backup('local');
    const remote = backup('remote');
    const merged = backup('merged');
    port.supportsWebDav.mockReturnValue(true);
    port.createBackup.mockReturnValue(local);
    port.parseBackup.mockReturnValue(remote);
    port.mergeBackups.mockReturnValue(merged);
    port.isCurrentBackupPayload.mockReturnValue(true);
    port.haveSameSyncedLearningData.mockReturnValue(true);
    port.nativeHttpRequest.mockResolvedValueOnce({
      status: 200,
      headers: { ETag: '"v1"' },
      data: '{}',
    });

    await expect(
      syncWebDav(CONFIG, { skipUnchangedWrite: true }),
    ).resolves.toMatchObject({ syncedAt: expect.any(String) });

    expect(port.nativeHttpRequest).toHaveBeenCalledTimes(1);
    expect(port.haveSameSyncedLearningData).toHaveBeenCalledWith(
      remote,
      merged,
    );
    expect(port.applyBackup).toHaveBeenCalledWith(merged, 'merge', {
      source: 'sync',
    });
  });
});
