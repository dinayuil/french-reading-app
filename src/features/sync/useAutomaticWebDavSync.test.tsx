import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  supportsWebDav: vi.fn(),
  loadWebDavCredentials: vi.fn(),
  notifyStudyDataChanged: vi.fn(),
  syncWebDav: vi.fn(),
  subscribeToLocalStudyRecords: vi.fn(),
  isNativeApp: vi.fn(),
  addListener: vi.fn(),
}));

vi.mock('../../platform/http', () => ({
  supportsWebDav: mocks.supportsWebDav,
}));

vi.mock('../../platform/webdavCredentials', () => ({
  loadWebDavCredentials: mocks.loadWebDavCredentials,
}));

vi.mock('../../lib/studyDataEvents', () => ({
  notifyStudyDataChanged: mocks.notifyStudyDataChanged,
}));

vi.mock('./webdav', () => ({
  syncWebDav: mocks.syncWebDav,
}));

vi.mock('../data/studyData', () => ({
  subscribeToLocalStudyRecords: mocks.subscribeToLocalStudyRecords,
}));

vi.mock('../../platform/runtime', () => ({
  isNativeApp: mocks.isNativeApp,
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: mocks.addListener },
}));

import { useAutomaticWebDavSync } from './useAutomaticWebDavSync';
import { runWebDavExclusively } from './webdavQueue';

const SAVED_CREDENTIALS = {
  url: 'https://dav.example.com/books',
  username: 'reader',
  password: 'secret',
};
const SYNCED_AT = '2026-11-29T10:00:00.000Z';

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();
  });
}

function localChangeListener(): () => void {
  const listener = mocks.subscribeToLocalStudyRecords.mock.calls[0]?.[0];
  if (typeof listener !== 'function') {
    throw new Error('useAutomaticWebDavSync did not subscribe to local changes');
  }
  return listener as () => void;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.supportsWebDav.mockReturnValue(true);
  mocks.isNativeApp.mockReturnValue(false);
  mocks.loadWebDavCredentials.mockResolvedValue(SAVED_CREDENTIALS);
  mocks.syncWebDav.mockResolvedValue({ syncedAt: SYNCED_AT });
  mocks.subscribeToLocalStudyRecords.mockReturnValue(vi.fn());
  mocks.notifyStudyDataChanged.mockReturnValue(undefined);
  mocks.addListener.mockResolvedValue({
    remove: vi.fn().mockResolvedValue(undefined),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(window.navigator, 'onLine');
});

describe('useAutomaticWebDavSync', () => {
  it('does nothing outside the installed app', async () => {
    mocks.supportsWebDav.mockReturnValue(false);

    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(result.current).toBeNull();
    expect(mocks.subscribeToLocalStudyRecords).not.toHaveBeenCalled();
    expect(mocks.loadWebDavCredentials).not.toHaveBeenCalled();
    expect(mocks.syncWebDav).not.toHaveBeenCalled();
  });

  it('loads saved credentials on startup and stays idle when none are saved', async () => {
    mocks.loadWebDavCredentials.mockResolvedValue(null);

    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(mocks.loadWebDavCredentials).toHaveBeenCalledTimes(1);
    expect(mocks.syncWebDav).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('syncs saved credentials at startup', async () => {
    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(mocks.loadWebDavCredentials).toHaveBeenCalledTimes(1);
    expect(mocks.syncWebDav).toHaveBeenCalledWith(SAVED_CREDENTIALS, {
      skipUnchangedWrite: true,
    });
    expect(mocks.notifyStudyDataChanged).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ state: 'success', syncedAt: SYNCED_AT });
  });

  it('coalesces a burst of local changes without starving the timer', async () => {
    renderHook(() => useAutomaticWebDavSync());
    await settle();
    mocks.syncWebDav.mockClear();

    const listener = localChangeListener();
    act(() => listener());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    act(() => listener());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });

    expect(mocks.syncWebDav).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);
  });

  it('schedules one delayed follow-up for local data changed during an in-flight sync', async () => {
    let resolveFirst!: (value: { syncedAt: string }) => void;
    const firstSync = new Promise<{ syncedAt: string }>((resolve) => {
      resolveFirst = resolve;
    });
    mocks.syncWebDav
      .mockReturnValueOnce(firstSync)
      .mockResolvedValue({ syncedAt: SYNCED_AT });

    renderHook(() => useAutomaticWebDavSync());
    await settle();
    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);

    const listener = localChangeListener();
    act(() => {
      listener();
      listener();
    });

    await act(async () => {
      resolveFirst({ syncedAt: SYNCED_AT });
      await Promise.resolve();
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    act(() => listener());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(2);
  });

  it('lets foreground focus replace the delayed follow-up with an immediate sync', async () => {
    let resolveFirst!: (value: { syncedAt: string }) => void;
    const firstSync = new Promise<{ syncedAt: string }>((resolve) => {
      resolveFirst = resolve;
    });
    mocks.syncWebDav
      .mockReturnValueOnce(firstSync)
      .mockResolvedValue({ syncedAt: SYNCED_AT });

    renderHook(() => useAutomaticWebDavSync());
    await settle();

    const listener = localChangeListener();
    act(() => listener());
    await act(async () => {
      resolveFirst({ syncedAt: SYNCED_AT });
      await Promise.resolve();
    });
    await settle();
    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(2);
  });

  it('does not start while the document is hidden', async () => {
    setVisibility('hidden');

    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(result.current).toBeNull();
    expect(mocks.loadWebDavCredentials).not.toHaveBeenCalled();
    expect(mocks.syncWebDav).not.toHaveBeenCalled();

    const listener = localChangeListener();
    act(() => listener());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(mocks.syncWebDav).not.toHaveBeenCalled();

    await act(async () => {
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);
  });

  it('recovers when the connection returns', async () => {
    setOnline(false);

    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(result.current).toEqual({ state: 'offline' });
    expect(mocks.syncWebDav).not.toHaveBeenCalled();

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ state: 'success', syncedAt: SYNCED_AT });
  });

  it('retries a transient network failure once while in the foreground', async () => {
    const networkError = Object.assign(new Error('unreachable'), {
      code: 'network',
    });
    mocks.syncWebDav
      .mockRejectedValueOnce(networkError)
      .mockResolvedValueOnce({ syncedAt: SYNCED_AT });

    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ state: 'error', code: 'network' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual({ state: 'success', syncedAt: SYNCED_AT });
  });

  it('resumes from the Android app state change and removes the listener', async () => {
    mocks.isNativeApp.mockReturnValue(true);
    const remove = vi.fn().mockResolvedValue(undefined);
    mocks.addListener.mockResolvedValue({ remove });

    const { unmount } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(mocks.addListener).toHaveBeenCalledWith(
      'appStateChange',
      expect.any(Function),
    );
    const handler = mocks.addListener.mock.calls[0][1] as (state: {
      isActive: boolean;
    }) => void;
    mocks.syncWebDav.mockClear();

    act(() => handler({ isActive: false }));
    act(() => handler({ isActive: true }));
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);

    unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('runs a startup sync only after a manual operation finishes', async () => {
    let releaseManual!: () => void;
    const manualGate = new Promise<void>((resolve) => {
      releaseManual = resolve;
    });
    const manualRun = runWebDavExclusively(async () => {
      await manualGate;
      return 'manual';
    });

    const { result } = renderHook(() => useAutomaticWebDavSync());
    await settle();

    expect(mocks.syncWebDav).not.toHaveBeenCalled();

    await act(async () => {
      releaseManual();
      await manualRun;
    });
    await settle();

    expect(mocks.syncWebDav).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ state: 'success', syncedAt: SYNCED_AT });
  });
});

describe('runWebDavExclusively', () => {
  it('serializes operations in call order', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const first = runWebDavExclusively(async () => {
      order.push('first:start');
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      order.push('first:end');
      return 'first';
    });
    const second = runWebDavExclusively(async () => {
      order.push('second');
      return 'second';
    });

    await Promise.resolve();
    expect(order).toEqual(['first:start']);

    releaseFirst();
    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('does not let a failed operation block later operations', async () => {
    await expect(
      runWebDavExclusively(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    await expect(runWebDavExclusively(async () => 'next')).resolves.toBe('next');
  });
});
