import { useEffect, useState } from 'react';
import { App } from '@capacitor/app';
import { subscribeToLocalStudyRecords } from '../data/studyData';
import { loadWebDavCredentials } from '../../platform/webdavCredentials';
import { supportsWebDav } from '../../platform/http';
import { isNativeApp } from '../../platform/runtime';
import { notifyStudyDataChanged } from '../../lib/studyDataEvents';
import { syncWebDav, type WebDavConfig, type WebDavErrorCode } from './webdav';
import { runWebDavExclusively } from './webdavQueue';

/** Quiet period for merging local learning-data writes into one sync. */
const LOCAL_CHANGE_DELAY_MS = 3_000;
/** One bounded retry for a transient network failure in the foreground. */
const NETWORK_RETRY_DELAY_MS = 4_000;
const MAX_NETWORK_RETRIES = 1;

export type AutomaticWebDavStatus =
  | { state: 'syncing' }
  | { state: 'offline' }
  | { state: 'success'; syncedAt: string }
  | { state: 'error'; code?: WebDavErrorCode };

function getWebDavErrorCode(error: unknown): WebDavErrorCode | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? (code as WebDavErrorCode) : undefined;
}

/**
 * Synchronizes saved WebDAV credentials while the app is open: at startup,
 * when the app returns to the foreground or reconnects, and shortly after
 * local learning data changes. Manual syncs share the same exclusive queue.
 *
 * Returns null when WebDAV is unavailable or no credentials are saved.
 */
export function useAutomaticWebDavSync(): AutomaticWebDavStatus | null {
  const [status, setStatus] = useState<AutomaticWebDavStatus | null>(null);

  useEffect(() => {
    if (!supportsWebDav()) return;

    let active = true;
    let autoRunning = false;
    let dirty = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let networkRetries = 0;
    let online =
      typeof navigator === 'undefined' || navigator.onLine !== false;
    let appActive = true;

    const setLiveStatus = (next: AutomaticWebDavStatus | null) => {
      if (active) setStatus(next);
    };

    const clearDebounce = () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
    };

    const clearRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const canStart = () =>
      active &&
      appActive &&
      online &&
      (typeof document === 'undefined' ||
        document.visibilityState === 'visible');

    /**
     * Runs one automatic attempt. Reads the saved credentials only here,
     * inside the shared queue, so account changes are always picked up.
     * Resolves true when a bounded network retry is warranted.
     */
    const runSync = async (): Promise<boolean> => {
      if (!canStart()) {
        if (active && !online) setLiveStatus({ state: 'offline' });
        return false;
      }

      let config: WebDavConfig | null;
      try {
        config = await loadWebDavCredentials();
      } catch {
        setLiveStatus({ state: 'error' });
        return false;
      }

      if (!active) return false;
      if (!config) {
        setLiveStatus(null);
        return false;
      }

      // The app may have gone to the background while credentials loaded.
      if (!canStart()) {
        if (active && !online) setLiveStatus({ state: 'offline' });
        return false;
      }

      setLiveStatus({ state: 'syncing' });

      try {
        const result = await syncWebDav(config, { skipUnchangedWrite: true });
        notifyStudyDataChanged();
        if (active) {
          setLiveStatus({ state: 'success', syncedAt: result.syncedAt });
        }
        return false;
      } catch (error) {
        if (!active) return false;
        const code = getWebDavErrorCode(error);
        if (code === 'network' && online) {
          setLiveStatus({ state: 'error', code });
          return true;
        }
        setLiveStatus(online ? { state: 'error', code } : { state: 'offline' });
        return false;
      }
    };

    const start = () => {
      if (!active || autoRunning) return;
      clearDebounce();
      autoRunning = true;
      // The upcoming sync reads the latest local data, so writes seen before
      // this point are covered; writes during the sync set `dirty` again.
      dirty = false;

      void runWebDavExclusively(runSync)
        .then((retry) => {
          autoRunning = false;
          if (!active) return;

          if (dirty) {
            scheduleDirtySync();
            return;
          }

          if (
            retry &&
            online &&
            networkRetries < MAX_NETWORK_RETRIES &&
            canStart()
          ) {
            networkRetries += 1;
            clearRetry();
            retryTimer = setTimeout(() => {
              retryTimer = null;
              start();
            }, NETWORK_RETRY_DELAY_MS);
          }
        })
        .catch(() => {
          autoRunning = false;
        });
    };

    /**
     * Schedules the single coalesced follow-up for local writes, including
     * writes that arrived while a sync was in flight. Foreground/reconnect
     * triggers still clear this timer and sync immediately.
     */
    const scheduleDirtySync = () => {
      if (!active || autoRunning) return;
      clearRetry();
      networkRetries = 0;
      if (!online) {
        setLiveStatus({ state: 'offline' });
        return;
      }
      if (debounceTimer !== null) return;
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        start();
      }, LOCAL_CHANGE_DELAY_MS);
    };

    /** Startup, foreground and reconnect triggers sync immediately. */
    const requestNow = () => {
      if (!active) return;
      clearDebounce();
      clearRetry();
      networkRetries = 0;
      start();
    };

    /** Local writes wait briefly so a burst becomes one sync. */
    const requestSoon = () => {
      dirty = true;
      if (!active || autoRunning) return;
      scheduleDirtySync();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestNow();
        return;
      }
      clearDebounce();
      clearRetry();
    };

    const handleFocus = () => {
      if (document.visibilityState === 'visible') requestNow();
    };

    const handleOnline = () => {
      online = true;
      requestNow();
    };

    const handleOffline = () => {
      online = false;
      clearDebounce();
      clearRetry();
      if (active && !autoRunning) setLiveStatus({ state: 'offline' });
    };

    const unsubscribe = subscribeToLocalStudyRecords(requestSoon);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    let removeAppStateListener: (() => void) | undefined;
    if (isNativeApp()) {
      void App.addListener('appStateChange', ({ isActive }) => {
        if (!active) return;
        appActive = isActive;
        if (isActive) {
          requestNow();
          return;
        }
        clearDebounce();
        clearRetry();
      })
        .then((handle) => {
          if (!active) {
            void handle.remove();
            return;
          }
          removeAppStateListener = () => {
            void handle.remove();
          };
        })
        .catch(() => undefined);
    }

    requestNow();

    return () => {
      active = false;
      clearDebounce();
      clearRetry();
      unsubscribe();
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      removeAppStateListener?.();
    };
  }, []);

  return status;
}
