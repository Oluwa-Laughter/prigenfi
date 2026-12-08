import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Owner webhook HMAC secrets. Generated server-side (256 bits), shown to the
 * owner exactly once, stored only AES-256-GCM encrypted under the operator
 * key with owner + chain as associated data. A missing or invalid operator
 * key fails closed: webhooks are then unavailable.
 */
const validKey = /^[a-f0-9]{64}$/;
const validOwner = /^0x[a-f0-9]{40}$/;

export function newWebhookSecret() {
  return `pfw_${randomBytes(32).toString("hex")}`;
}

function key(hex: string | undefined) {
  if (!hex || !validKey.test(hex.toLowerCase()))
    throw new Error("WEBHOOK_KEY_UNAVAILABLE");
  return Buffer.from(hex, "hex");
}
function aad(owner: string, chainId: number) {
  if (!validOwner.test(owner) || !Number.isSafeInteger(chainId))
    throw new Error("INVALID_WEBHOOK_CONTEXT");
  return Buffer.from(`webhook:${owner}:${chainId}`, "utf8");
}

export function encryptWebhookSecret(
  secret: string,
  operatorKey: string | undefined,
  owner: string,
  chainId: number,
) {
  if (!/^pfw_[a-f0-9]{64}$/.test(secret)) throw new Error("INVALID_SECRET");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(operatorKey), iv);
  cipher.setAAD(aad(owner, chainId));
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `v1.${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${body.toString("hex")}`;
}

/** Returns null on any failure; never throws ciphertext details. */
export function decryptWebhookSecret(
  encoded: string,
  operatorKey: string | undefined,
  owner: string,
  chainId: number,
): string | null {
  const match = /^v1\.([a-f0-9]{24})\.([a-f0-9]{32})\.([a-f0-9]{2,512})$/.exec(
    encoded,
  );
  if (!match) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key(operatorKey),
      Buffer.from(match[1], "hex"),
    );
    decipher.setAAD(aad(owner, chainId));
    decipher.setAuthTag(Buffer.from(match[2], "hex"));
    const secret = Buffer.concat([
      decipher.update(Buffer.from(match[3], "hex")),
      decipher.final(),
    ]).toString("utf8");
    return /^pfw_[a-f0-9]{64}$/.test(secret) ? secret : null;
  } catch {
    return null;
  }
}
