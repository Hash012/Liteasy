import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";

export function createProviderSecretCipher(encodedKey) {
  if (typeof encodedKey !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) {
    throw new Error("provider_secret_master_key_invalid");
  }
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64") !== encodedKey) {
    throw new Error("provider_secret_master_key_invalid");
  }
  return Object.freeze({
    fingerprint(domain, value) {
      return createHmac("sha256", key).update(JSON.stringify([domain, value])).digest("hex");
    },
    encrypt(secret, reference) {
      if (typeof secret !== "string" || secret.length < 1 || secret.length > 4096 || /[\r\n]/.test(secret) ||
          typeof reference !== "string" || !reference) throw new Error("provider_secret_invalid");
      const iv = randomBytes(12);
      const cipher = createCipheriv(algorithm, key, iv);
      cipher.setAAD(Buffer.from(reference, "utf8"));
      const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
      return { ciphertext, iv, tag: cipher.getAuthTag(), version: 1 };
    },
    decrypt(record, reference) {
      try {
        if (record.version !== 1 || typeof reference !== "string" || !reference ||
            !Buffer.isBuffer(record.iv) || record.iv.length !== 12 ||
            !Buffer.isBuffer(record.tag) || record.tag.length !== 16 ||
            !Buffer.isBuffer(record.ciphertext)) throw new Error();
        const decipher = createDecipheriv(algorithm, key, record.iv);
        decipher.setAAD(Buffer.from(reference, "utf8"));
        decipher.setAuthTag(record.tag);
        return Buffer.concat([decipher.update(record.ciphertext), decipher.final()]).toString("utf8");
      } catch {
        throw new Error("provider_secret_decryption_failed");
      }
    }
  });
}
