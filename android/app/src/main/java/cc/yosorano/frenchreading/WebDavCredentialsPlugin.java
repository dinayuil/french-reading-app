package cc.yosorano.frenchreading;

import android.content.Context;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.UnrecoverableKeyException;
import java.util.Arrays;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Stores the single latest WebDAV credential set in an app-private file that
 * Android Auto Backup does not copy. AndroidKeyStore holds an AES/GCM key, so
 * only the IV and ciphertext reach the disk.
 */
@CapacitorPlugin(name = "WebDavCredentials")
public class WebDavCredentialsPlugin extends Plugin {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "frp_webdav_credentials";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int KEY_SIZE_BITS = 256;
    private static final int GCM_TAG_BITS = 128;
    private static final byte VERSION = 1;
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = GCM_TAG_BITS / 8;
    private static final int ENVELOPE_BYTES = 1 + IV_BYTES + TAG_BYTES;

    private static final int MAX_URL_LENGTH = 2048;
    private static final int MAX_USERNAME_LENGTH = 512;
    private static final int MAX_PASSWORD_LENGTH = 4096;
    private static final int MAX_FILE_BYTES = 64 * 1024;
    private static final int MAX_PAYLOAD_BYTES = MAX_FILE_BYTES - ENVELOPE_BYTES;
    private static final Pattern CONTROL_CHARACTERS = Pattern.compile("[\\x00-\\x1f\\x7f]");

    private static final String FILE_NAME = "webdav-credentials.bin";
    private static final String INVALID_CREDENTIALS = "Invalid WebDAV credentials.";
    private static final String UNREADABLE_CREDENTIALS = "Stored WebDAV credentials could not be read.";
    private static final String UNWRITABLE_CREDENTIALS = "WebDAV credentials could not be saved.";

    @PluginMethod
    public synchronized void load(PluginCall call) {
        try {
            JSObject credentials = readCredentials();
            JSObject result = new JSObject();
            result.put("credentials", credentials == null ? JSONObject.NULL : credentials);
            call.resolve(result);
        } catch (GeneralSecurityException | IOException | JSONException error) {
            call.reject(UNREADABLE_CREDENTIALS);
        }
    }

    @PluginMethod
    public synchronized void save(PluginCall call) {
        String url = call.getString("url");
        String username = call.getString("username");
        String password = call.getString("password");
        if (!isValidEntry(url, username, password)) {
            call.reject(INVALID_CREDENTIALS);
            return;
        }

        try {
            JSONObject payload = new JSONObject();
            payload.put("url", url);
            payload.put("username", username);
            payload.put("password", password);
            byte[] plain = payload.toString().getBytes(StandardCharsets.UTF_8);
            if (plain.length > MAX_PAYLOAD_BYTES) {
                throw new GeneralSecurityException("Credential payload is too large.");
            }
            writeEncrypted(plain);
            call.resolve();
        } catch (GeneralSecurityException | IOException | JSONException error) {
            call.reject(UNWRITABLE_CREDENTIALS);
        }
    }

    private JSObject readCredentials() throws GeneralSecurityException, IOException, JSONException {
        File file = new File(noBackupDirectory(), FILE_NAME);
        if (file.length() > MAX_FILE_BYTES) {
            throw new GeneralSecurityException("Invalid credential store.");
        }

        byte[] stored;
        try {
            stored = new AtomicFile(file).readFully();
        } catch (FileNotFoundException error) {
            if (file.exists()) {
                throw error;
            }
            return null;
        }
        if (stored.length > MAX_FILE_BYTES) {
            throw new GeneralSecurityException("Invalid credential store.");
        }

        JSONObject payload = new JSONObject(new String(decrypt(stored), StandardCharsets.UTF_8));
        Object url = payload.opt("url");
        Object username = payload.opt("username");
        Object password = payload.opt("password");
        if (
            !(url instanceof String) ||
            !(username instanceof String) ||
            !(password instanceof String) ||
            !isValidEntry((String) url, (String) username, (String) password)
        ) {
            throw new GeneralSecurityException("Invalid credential store.");
        }

        JSObject credentials = new JSObject();
        credentials.put("url", (String) url);
        credentials.put("username", (String) username);
        credentials.put("password", (String) password);
        return credentials;
    }

    private void writeEncrypted(byte[] plain) throws GeneralSecurityException, IOException {
        byte[] stored;
        try {
            stored = encrypt(plain, getOrCreateKey());
        } catch (UnrecoverableKeyException error) {
            deleteKeyQuietly();
            stored = encrypt(plain, getOrCreateKey());
        }

        AtomicFile file = new AtomicFile(new File(noBackupDirectory(), FILE_NAME));
        FileOutputStream output = null;
        try {
            output = file.startWrite();
            output.write(stored);
            file.finishWrite(output);
            output = null;
        } finally {
            if (output != null) {
                file.failWrite(output);
            }
        }
    }

    private File noBackupDirectory() throws IOException {
        Context context = getContext();
        File directory = context == null ? null : context.getNoBackupFilesDir();
        if (directory == null) {
            throw new IOException("No credential directory.");
        }
        return directory;
    }

    private static boolean isValidEntry(String url, String username, String password) {
        if (
            url == null ||
            url.length() == 0 ||
            url.length() > MAX_URL_LENGTH ||
            !url.equals(url.trim()) ||
            CONTROL_CHARACTERS.matcher(url).find() ||
            username == null ||
            username.length() == 0 ||
            username.length() > MAX_USERNAME_LENGTH ||
            !username.equals(username.trim()) ||
            CONTROL_CHARACTERS.matcher(username).find() ||
            password == null ||
            password.length() == 0 ||
            password.length() > MAX_PASSWORD_LENGTH
        ) {
            return false;
        }

        Uri target = Uri.parse(url);
        String scheme = target.getScheme();
        return (
            scheme != null &&
            (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https")) &&
            target.getHost() != null &&
            target.getHost().length() > 0 &&
            target.getUserInfo() == null &&
            target.getQuery() == null &&
            target.getFragment() == null
        );
    }

    private static byte[] decrypt(byte[] stored) throws GeneralSecurityException, IOException {
        if (stored.length < ENVELOPE_BYTES || stored[0] != VERSION) {
            throw new GeneralSecurityException("Invalid credential store.");
        }
        SecretKey key = loadKey();
        if (key == null) {
            throw new GeneralSecurityException("Credential key is missing.");
        }

        byte[] iv = Arrays.copyOfRange(stored, 1, 1 + IV_BYTES);
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
        return cipher.doFinal(stored, 1 + IV_BYTES, stored.length - 1 - IV_BYTES);
    }

    private static byte[] encrypt(byte[] plain, SecretKey key) throws GeneralSecurityException {
        // The Keystore generates a fresh random IV for each encryption because
        // the key requires randomized encryption. GCM uses 12-byte IVs here.
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_BYTES) {
            throw new GeneralSecurityException("Invalid generated IV.");
        }

        byte[] ciphertext = cipher.doFinal(plain);
        byte[] stored = new byte[1 + IV_BYTES + ciphertext.length];
        stored[0] = VERSION;
        System.arraycopy(iv, 0, stored, 1, IV_BYTES);
        System.arraycopy(ciphertext, 0, stored, 1 + IV_BYTES, ciphertext.length);
        return stored;
    }

    private static KeyStore keyStore() throws GeneralSecurityException, IOException {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        return keyStore;
    }

    private static SecretKey loadKey() throws GeneralSecurityException, IOException {
        Key key = keyStore().getKey(KEY_ALIAS, null);
        return key instanceof SecretKey && "AES".equalsIgnoreCase(key.getAlgorithm())
            ? (SecretKey) key
            : null;
    }

    private static SecretKey getOrCreateKey() throws GeneralSecurityException, IOException {
        KeyStore keyStore = keyStore();
        Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey && "AES".equalsIgnoreCase(existing.getAlgorithm())) {
            return (SecretKey) existing;
        }
        if (existing != null) {
            keyStore.deleteEntry(KEY_ALIAS);
        }

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .setKeySize(KEY_SIZE_BITS)
                .build()
        );
        return generator.generateKey();
    }

    private static void deleteKeyQuietly() {
        try {
            KeyStore keyStore = keyStore();
            if (keyStore.containsAlias(KEY_ALIAS)) {
                keyStore.deleteEntry(KEY_ALIAS);
            }
        } catch (GeneralSecurityException | IOException ignored) {
            // A persistent problem is reported as a save failure by the caller.
        }
    }
}
