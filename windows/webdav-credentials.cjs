const { randomBytes } = require('node:crypto');
const { promises: fs } = require('node:fs');
const path = require('node:path');

const CREDENTIALS_FILE = 'webdav-credentials.bin';
const KEY_WRITE_TIMEOUT_MS = 12_000;
const KEY_WRITE_POLL_MS = 100;
const MAX_URL_LENGTH = 2048;
const MAX_USERNAME_LENGTH = 512;
const MAX_PASSWORD_LENGTH = 4096;
const MAX_FILE_BYTES = 64 * 1024;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

const INVALID_CREDENTIALS = 'Invalid WebDAV credentials.';
const UNREADABLE_CREDENTIALS = 'Stored WebDAV credentials could not be read.';
const UNWRITABLE_CREDENTIALS = 'WebDAV credentials could not be saved.';

/**
 * Validates one complete WebDAV credential record and returns a fresh copy so
 * only the three expected fields can reach encrypted storage.
 */
function validateCredentials(input) {
  if (typeof input !== 'object' || input === null) {
    throw new Error(INVALID_CREDENTIALS);
  }

  const { url, username, password } = input;
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    url !== url.trim() ||
    CONTROL_CHARACTERS.test(url) ||
    typeof username !== 'string' ||
    username.length === 0 ||
    username.length > MAX_USERNAME_LENGTH ||
    username !== username.trim() ||
    CONTROL_CHARACTERS.test(username) ||
    typeof password !== 'string' ||
    password.length === 0 ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error(INVALID_CREDENTIALS);
  }

  const target = URL.parse(url);
  if (
    !target ||
    (target.protocol !== 'http:' && target.protocol !== 'https:') ||
    !target.host ||
    target.username ||
    target.password ||
    url.includes('?') ||
    url.includes('#')
  ) {
    throw new Error(INVALID_CREDENTIALS);
  }

  return { url, username, password };
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function encryptionKeyIsPersisted(localStatePath) {
  try {
    const text = await fs.readFile(localStatePath, 'utf8');
    const key = JSON.parse(text)?.os_crypt?.encrypted_key;
    if (typeof key !== 'string' || key.length === 0) return false;
    try {
      const handle = await fs.open(localStatePath, 'r+');
      try {
        await handle.sync();
      } finally {
        await handle.close().catch(() => undefined);
      }
    } catch {
      // The key is already on disk; a failed fsync must not discard it.
    }
    return true;
  } catch {
    return false;
  }
}

async function writeEncryptedFile(file, encrypted) {
  const temporary = `${file}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
  let handle;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(encrypted);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(temporary, file);
  } catch {
    if (handle) await handle.close().catch(() => undefined);
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw new Error(UNWRITABLE_CREDENTIALS);
  }
}

/**
 * Creates the single-record WebDAV credential store. Encryption is delegated
 * to Electron safeStorage (DPAPI on Windows); there is deliberately no
 * plaintext path, and no error detail crosses the IPC boundary.
 */
function createWebDavCredentialsStore({ safeStorage, userDataPath, sessionDataPath = userDataPath }) {
  if (
    !safeStorage ||
    typeof safeStorage.isEncryptionAvailable !== 'function' ||
    typeof safeStorage.encryptString !== 'function' ||
    typeof safeStorage.decryptString !== 'function' ||
    typeof userDataPath !== 'string' ||
    userDataPath.length === 0 ||
    typeof sessionDataPath !== 'string' ||
    sessionDataPath.length === 0
  ) {
    throw new Error('WebDAV credential storage is unavailable.');
  }

  const file = path.join(userDataPath, CREDENTIALS_FILE);
  const localStatePath = path.join(sessionDataPath, 'Local State');

  // Creates the OSCrypt key early. Chromium persists it in Local State on a
  // ~10s timer or at graceful shutdown; save() waits for that write so an
  // immediate forced exit cannot strand the ciphertext under a lost key.
  function warm() {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        safeStorage.encryptString('frp-safe-storage-warmup');
      }
    } catch {
      // save() and load() report generic errors when they actually run.
    }
  }

  async function waitForEncryptionKey() {
    const deadline = Date.now() + KEY_WRITE_TIMEOUT_MS;
    for (;;) {
      if (await encryptionKeyIsPersisted(localStatePath)) return true;
      if (Date.now() >= deadline) return false;
      await delay(KEY_WRITE_POLL_MS);
    }
  }

  async function load() {
    let encrypted;
    try {
      const stats = await fs.stat(file);
      if (!stats.isFile() || stats.size === 0 || stats.size > MAX_FILE_BYTES) {
        throw new Error(UNREADABLE_CREDENTIALS);
      }
      encrypted = await fs.readFile(file);
    } catch (error) {
      if (error?.code === 'ENOENT') return { credentials: null };
      throw new Error(UNREADABLE_CREDENTIALS);
    }

    try {
      if (!safeStorage.isEncryptionAvailable()) throw new Error();
      const text = safeStorage.decryptString(encrypted);
      return { credentials: validateCredentials(JSON.parse(text)) };
    } catch {
      throw new Error(UNREADABLE_CREDENTIALS);
    }
  }

  async function save(input) {
    const credentials = validateCredentials(input);

    try {
      if (!safeStorage.isEncryptionAvailable()) throw new Error();
    } catch {
      throw new Error(UNWRITABLE_CREDENTIALS);
    }

    if (!(await waitForEncryptionKey())) {
      throw new Error(UNWRITABLE_CREDENTIALS);
    }

    let encrypted;
    try {
      encrypted = safeStorage.encryptString(JSON.stringify(credentials));
    } catch {
      throw new Error(UNWRITABLE_CREDENTIALS);
    }

    if (!Buffer.isBuffer(encrypted) || encrypted.length === 0 || encrypted.length > MAX_FILE_BYTES) {
      throw new Error(UNWRITABLE_CREDENTIALS);
    }

    await writeEncryptedFile(file, encrypted);
  }

  return { load, save, warm };
}

module.exports = { createWebDavCredentialsStore };
