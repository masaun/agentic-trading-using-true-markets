/**
 * Encryption of what the database must not be able to read or change: signer keys and the payloads waiting to be
 * signed. The key stays in the server's environment. No imports from this app: db/migrate.mjs loads this file too.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const TAG_BYTES = 16;
const VERSION = "v1";

/** The record a value belongs to. A value copied to another record, or whose record changed, does not decrypt. */
export const context = {
  signer: (externalWallet: string, userId: string) => ["signer", externalWallet, userId],
  pendingSigner: (externalRefId: string) => ["pending-signer", externalRefId],
  pendingItem: (kind: string, id: string, userId: string) => ["pending-item", kind, id, userId],
};

function key(): Buffer {
  const hex = process.env.STORE_ENCRYPTION_KEY?.trim();
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("Set STORE_ENCRYPTION_KEY to 64 hex characters (for example the output of `openssl rand -hex 32`)");
  }
  return Buffer.from(hex, "hex");
}

/** `v1.<iv>.<tag>.<ciphertext>` (AES-256-GCM, base64url). */
export function encrypt(value: unknown, boundTo: string[]): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(JSON.stringify(boundTo)));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url"))].join(".");
}

export function decrypt<T>(sealed: string, boundTo: string[]): T {
  const secret = key();
  try {
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== VERSION) throw new Error("unknown format");
    const decipher = createDecipheriv(ALGORITHM, secret, Buffer.from(iv, "base64url"), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(JSON.stringify(boundTo)));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8"));
  } catch {
    throw new Error("A stored record could not be decrypted: STORE_ENCRYPTION_KEY is not the key it was saved with, or the record was altered.");
  }
}
