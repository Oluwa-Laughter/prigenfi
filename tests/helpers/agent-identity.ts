import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const SPKI_PREFIX = "308207b2300b0609608648016503040312038207a100";

/**
 * A throwaway in-memory agent identity for tests. Never written anywhere.
 * Product code only verifies; real agents hold their own key.
 */
export function ephemeralAgentIdentity() {
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const der = Buffer.concat([Buffer.from(SPKI_PREFIX, "hex"), publicKey]);
  const lines = der.toString("base64").match(/.{1,64}/g) ?? [];
  return {
    publicKey,
    publicKeyPem: `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----\n`,
    sign: (message: string, context?: string) =>
      ml_dsa65.sign(
        new TextEncoder().encode(message),
        secretKey,
        context ? { context: new TextEncoder().encode(context) } : {},
      ),
  };
}
