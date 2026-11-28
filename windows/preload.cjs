'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const WEBDAV_CHANNEL = 'french-reading-desktop:webdav-request';
const WEBDAV_CREDENTIALS_LOAD_CHANNEL = 'french-reading-desktop:webdav-credentials-load';
const WEBDAV_CREDENTIALS_SAVE_CHANNEL = 'french-reading-desktop:webdav-credentials-save';

/**
 * The desktop renderer gets only explicit capabilities: WebDAV requests and
 * the encrypted credential record. Node, the rest of ipcRenderer, and
 * unrelated IPC channels stay outside the page.
 */
const desktopApi = Object.freeze({
  webdavRequest(options) {
    return ipcRenderer.invoke(WEBDAV_CHANNEL, options);
  },
});

const webDavCredentials = Object.freeze({
  load() {
    return ipcRenderer.invoke(WEBDAV_CREDENTIALS_LOAD_CHANNEL);
  },
  save(credentials) {
    return ipcRenderer.invoke(WEBDAV_CREDENTIALS_SAVE_CHANNEL, credentials);
  },
});

contextBridge.exposeInMainWorld('frenchReadingDesktop', desktopApi);
contextBridge.exposeInMainWorld('frenchReadingWebDavCredentials', webDavCredentials);
