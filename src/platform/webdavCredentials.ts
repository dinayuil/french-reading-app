import { registerPlugin } from '@capacitor/core';
import type { WebDavConfig } from '../features/sync/webdav';

interface WebDavCredentialsStore {
  load(): Promise<{ credentials: WebDavConfig | null }>;
  save(credentials: WebDavConfig): Promise<void>;
}

declare global {
  interface Window {
    frenchReadingWebDavCredentials?: WebDavCredentialsStore;
  }
}

const androidStore = registerPlugin<WebDavCredentialsStore>('WebDavCredentials');

export async function loadWebDavCredentials(): Promise<WebDavConfig | null> {
  const store = window.frenchReadingWebDavCredentials ?? androidStore;
  const { credentials } = await store.load();
  return credentials;
}

export function saveWebDavCredentials(config: WebDavConfig): Promise<void> {
  const store = window.frenchReadingWebDavCredentials ?? androidStore;
  return store.save(config);
}
