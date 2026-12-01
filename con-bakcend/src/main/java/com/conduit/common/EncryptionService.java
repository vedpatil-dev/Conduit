package com.conduit.common;

import com.conduit.config.ConduitProperties;
import org.springframework.stereotype.Service;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.security.SecureRandom;
import java.util.Base64;

/**
 * AES-256 GCM authenticated encryption/decryption service.
 * <p>
 * Ciphertext format: base64( IV (12 bytes) + encrypted_data_with_tag )
 */
@Service
public class EncryptionService {

    private static final String ALGORITHM = "AES";
    // Use AES-GCM with a 12-byte IV and 128-bit authentication tag instead of unauthenticated CBC to prevent ciphertext tampering and padding-oracle attacks.
    // All encrypted payloads now carry integrity verification and fail fast on modification or truncation.
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_LENGTH = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_TAG_BYTES = GCM_TAG_BITS / 8;
    private static final int KEY_LENGTH = 256;

    private final ConduitProperties properties;
    private final SecureRandom secureRandom = new SecureRandom();

    public EncryptionService(ConduitProperties properties) {
        this.properties = properties;
    }

    /**
     * Encrypt plaintext using the configured secret key.
     *
     * @param plaintext the text to encrypt
     * @return base64-encoded ciphertext (IV prepended)
     */
    public String encrypt(String plaintext) {
        return encrypt(plaintext, getKeySpec());
    }

    /**
     * Decrypt ciphertext using the configured secret key.
     *
     * @param ciphertext base64-encoded ciphertext (IV prepended)
     * @return decrypted plaintext
     */
    public String decrypt(String ciphertext) {
        return decrypt(ciphertext, getKeySpec());
    }

    /**
     * Encrypt with a specific key using authenticated AES-GCM.
     */
    public String encrypt(String plaintext, SecretKeySpec keySpec) {
        // Initialize GCM with a fresh 12-byte random IV and 128-bit tag so identical plaintexts produce distinct authenticated ciphertexts.
        // Callers receive tamper-evident base64 payloads safe for persistence at rest.
        try {
            byte[] iv = new byte[IV_LENGTH];
            secureRandom.nextBytes(iv);
            GCMParameterSpec gcmSpec = new GCMParameterSpec(GCM_TAG_BITS, iv);

            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, keySpec, gcmSpec);
            byte[] encrypted = cipher.doFinal(plaintext.getBytes(java.nio.charset.StandardCharsets.UTF_8));

            // Prepend IV to ciphertext
            byte[] combined = new byte[IV_LENGTH + encrypted.length];
            System.arraycopy(iv, 0, combined, 0, IV_LENGTH);
            System.arraycopy(encrypted, 0, combined, IV_LENGTH, encrypted.length);

            return Base64.getEncoder().encodeToString(combined);
        } catch (Exception e) {
            throw new RuntimeException("Encryption failed", e);
        }
    }

    /**
     * Decrypt with a specific key and verify the GCM authentication tag.
     */
    public String decrypt(String ciphertext, SecretKeySpec keySpec) {
        // Reject null or short payloads before array slicing so corrupted or truncated inputs fail clearly instead of throwing low-level array errors.
        // Verifying the GCM tag guarantees any modified ciphertext is rejected before plaintext is returned.
        try {
            if (ciphertext == null || ciphertext.isBlank()) {
                throw new IllegalArgumentException("Ciphertext must not be empty");
            }
            byte[] combined = Base64.getDecoder().decode(ciphertext);
            if (combined.length <= IV_LENGTH + GCM_TAG_BYTES) {
                throw new IllegalArgumentException("Ciphertext is too short to contain IV and authentication tag");
            }

            byte[] iv = new byte[IV_LENGTH];
            System.arraycopy(combined, 0, iv, 0, IV_LENGTH);
            GCMParameterSpec gcmSpec = new GCMParameterSpec(GCM_TAG_BITS, iv);

            byte[] encrypted = new byte[combined.length - IV_LENGTH];
            System.arraycopy(combined, IV_LENGTH, encrypted, 0, encrypted.length);

            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, keySpec, gcmSpec);
            byte[] decrypted = cipher.doFinal(encrypted);

            return new String(decrypted, java.nio.charset.StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException("Decryption failed", e);
        }
    }

    /**
     * Generate a new random AES-256 secret key and return it as a base64 string.
     */
    public static String generateSecretKey() {
        try {
            KeyGenerator keyGen = KeyGenerator.getInstance(ALGORITHM);
            keyGen.init(KEY_LENGTH);
            SecretKey key = keyGen.generateKey();
            return Base64.getEncoder().encodeToString(key.getEncoded());
        } catch (Exception e) {
            throw new RuntimeException("Failed to generate secret key", e);
        }
    }

    private SecretKeySpec getKeySpec() {
        String key = properties.getSecretKey();
        if (key == null || key.isBlank()) {
            throw new IllegalStateException(
                "No secret key configured. Run the setup wizard or set conduit.secret-key in conduit.yml");
        }
        byte[] keyBytes = Base64.getDecoder().decode(key);
        return new SecretKeySpec(keyBytes, ALGORITHM);
    }
}
