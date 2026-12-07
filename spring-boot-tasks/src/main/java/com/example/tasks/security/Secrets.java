package com.example.tasks.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

final class Secrets {

    private Secrets() {
    }

    /**
     * Compares in constant time. Both sides are hashed first, so the time taken does not reveal
     * the secret's length either.
     */
    static boolean matches(String candidate, String secret) {
        if (secret == null || secret.isEmpty() || candidate == null) {
            return false;
        }
        return MessageDigest.isEqual(sha256(candidate), sha256(secret));
    }

    static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
