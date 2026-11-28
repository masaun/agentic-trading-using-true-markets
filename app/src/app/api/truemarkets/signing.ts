import {
  createECDH,
  createPrivateKey,
  sign,
  type KeyObject,
} from "node:crypto";

/** Build a P-256 private KeyObject from a JWK (JSON), a PEM string or a 64-char hex scalar. */
export function loadP256Key(secret: string): KeyObject {
  if (secret.trim().startsWith("{")) return loadJwk(secret);
  const s = secret.trim().replace(/\\n/g, "\n");
  if (s.includes("BEGIN")) return createPrivateKey(s);
  const hex = s.replace(/^0x/, "").padStart(64, "0");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(hex, "hex"));
  const point = ecdh.getPublicKey(); // 04 || x || y
  return createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: Buffer.from(hex, "hex").toString("base64url"),
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
}

/**
 * The "private_key" object of a True Markets API key file.
 * Every failure gets the same fixed message: the original errors can quote the key, and messages reach the browser.
 */
function loadJwk(json: string): KeyObject {
  try {
    const jwk = JSON.parse(json);
    if (jwk.kty === "EC" && jwk.crv === "P-256" && jwk.d) return createPrivateKey({ key: jwk, format: "jwk" });
  } catch {
    /* reported below */
  }
  throw new Error('TM_API_PRIVATE_KEY is not a valid P-256 JWK. Paste only the "private_key" object of the API key file, wrapped in single quotes.');
}

/** Org token signature: ES256 over `{key_id}.{timestamp}`, r||s, base64url. */
export function signOrgToken(keyId: string, timestamp: number, key: KeyObject): string {
  return sign("sha256", Buffer.from(`${keyId}.${timestamp}`), {
    key,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

export interface SignerKeypair {
  privateKeyHex: string;
  publicKeyHex: string; // compressed, 66 hex chars
}

/** Fresh per-user signer keypair (the key that authorises that user's wallet payloads). */
export function generateSigner(): SignerKeypair {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    privateKeyHex: ecdh.getPrivateKey("hex").padStart(64, "0"),
    publicKeyHex: ecdh.getPublicKey("hex", "compressed"),
  };
}

/** Stamp a wallet payload exactly as received (docs: requests-and-signing). */
export function stamp(payload: string, signer: SignerKeypair): string {
  const key = loadP256Key(signer.privateKeyHex);
  const signature = sign("sha256", Buffer.from(payload), key).toString("hex"); // DER hex
  const json = JSON.stringify({
    publicKey: signer.publicKeyHex,
    signature,
    scheme: "SIGNATURE_SCHEME_TK_API_P256",
  });
  return Buffer.from(json).toString("base64url");
}
