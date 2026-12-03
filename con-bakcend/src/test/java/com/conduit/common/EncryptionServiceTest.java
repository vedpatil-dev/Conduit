package com.conduit.common;

import com.conduit.config.ConduitProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class EncryptionServiceTest {

    private EncryptionService encryptionService;

    @BeforeEach
    void setUp() {
        ConduitProperties props = new ConduitProperties();
        props.setSecretKey(EncryptionService.generateSecretKey());
        encryptionService = new EncryptionService(props);
    }

    @Test
    void encryptAndDecryptRoundTripUsesUniqueIvs() {
        String plaintext = "super-secret-token-value";
        String c1 = encryptionService.encrypt(plaintext);
        String c2 = encryptionService.encrypt(plaintext);

        assertNotEquals(c1, c2);
        assertEquals(plaintext, encryptionService.decrypt(c1));
        assertEquals(plaintext, encryptionService.decrypt(c2));
    }

    @Test
    void decryptRejectsTamperedOrShortCiphertext() {
        String ciphertext = encryptionService.encrypt("sensitive-data");
        char[] chars = ciphertext.toCharArray();
        chars[chars.length - 2] = chars[chars.length - 2] == 'A' ? 'B' : 'A';
        String tampered = new String(chars);

        assertThrows(RuntimeException.class, () -> encryptionService.decrypt(tampered));
        assertThrows(IllegalArgumentException.class, () -> encryptionService.decrypt("AAAA"));
        assertThrows(IllegalArgumentException.class, () -> encryptionService.decrypt(""));
    }
}
