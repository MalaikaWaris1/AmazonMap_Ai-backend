import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const ENVELOPE_PREFIX = "enc:v1";
const IV_LENGTH = 12; // NIST recommended 96-bit IV for GCM
const AUTH_TAG_LENGTH = 16; // 128-bit authentication tag
const KEY_HEX_REGEX = /^[0-9a-f]{64}$/i;

const createCryptoError = (message, code) => {
    const err = new Error(message);
    err.code = code;
    return err;
};

// Reads env at call time so ESM import order never breaks dotenv loading
const getEncryptionKey = () => {
    const rawKey = String(process.env.TOKEN_ENCRYPTION_KEY || "").trim();
    if (!KEY_HEX_REGEX.test(rawKey)) {
        throw createCryptoError(
            "TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).",
            "TOKEN_KEY_MISSING"
        );
    }
    return Buffer.from(rawKey, "hex");
};

export const isEncryptionKeyConfigured = () =>
    KEY_HEX_REGEX.test(String(process.env.TOKEN_ENCRYPTION_KEY || "").trim());

export const isEncryptedToken = (value) =>
    typeof value === "string" && value.startsWith(`${ENVELOPE_PREFIX}:`);

// Binds ciphertext to the exact workspace + store domain (blocks cross-tenant swapping)
export const buildStoreTokenAad = (workspaceId, shopDomain) =>
    `shopify:${String(workspaceId || "").trim().toLowerCase()}:${String(shopDomain || "")
        .trim()
        .toLowerCase()}`;

export const encryptToken = (plaintext, aad = "") => {
    if (!plaintext || typeof plaintext !== "string") {
        throw createCryptoError("Cannot encrypt an empty token.", "TOKEN_INVALID");
    }

    const key = getEncryptionKey();
    const iv = crypto.randomBytes(IV_LENGTH);

    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
        authTagLength: AUTH_TAG_LENGTH,
    });

    if (aad) {
        cipher.setAAD(Buffer.from(aad, "utf8"));
    }

    const encrypted = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return [
        ENVELOPE_PREFIX,
        iv.toString("base64url"),
        authTag.toString("base64url"),
        encrypted.toString("base64url"),
    ].join(":");
};

export const decryptToken = (payload, aad = "") => {
    if (!isEncryptedToken(payload)) {
        throw createCryptoError(
            "Stored token is not in an encrypted format.",
            "TOKEN_NOT_ENCRYPTED"
        );
    }

    const parts = payload.split(":");
    if (parts.length !== 5) {
        throw createCryptoError(
            "Stored encrypted token format is corrupted.",
            "TOKEN_DECRYPT_FAILED"
        );
    }

    const [, , ivB64, tagB64, dataB64] = parts;
    const key = getEncryptionKey();
    const iv = Buffer.from(ivB64, "base64url");
    const authTag = Buffer.from(tagB64, "base64url");
    const ciphertext = Buffer.from(dataB64, "base64url");

    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH || ciphertext.length === 0) {
        throw createCryptoError(
            "Stored encrypted token metadata is invalid.",
            "TOKEN_DECRYPT_FAILED"
        );
    }

    try {
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
            authTagLength: AUTH_TAG_LENGTH,
        });

        if (aad) {
            decipher.setAAD(Buffer.from(aad, "utf8"));
        }

        decipher.setAuthTag(authTag);

        const decrypted = Buffer.concat([
            decipher.update(ciphertext),
            decipher.final(),
        ]);

        return decrypted.toString("utf8");
    } catch {
        throw createCryptoError(
            "Failed to decrypt stored Shopify access token.",
            "TOKEN_DECRYPT_FAILED"
        );
    }
};