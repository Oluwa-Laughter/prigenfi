import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import {
  agentProvenanceSchema,
  canonicalJson,
  decodeBase64,
  hostedProposalSubmissionSchema,
  parseAgentPublicKey,
  proposalAttestation,
  verifyAgentSignature,
} from "../packages/shared/src/agent-provenance";
import { CRYPTO_INVENTORY } from "../packages/shared/src/crypto-inventory";
import { quantumPrivacyPosture } from "../packages/shared/src/privacy-posture";
import type { StrategyProposalDraft } from "../packages/shared/src/strategy-proposals";
import { ephemeralAgentIdentity } from "./helpers/agent-identity";

const nist = JSON.parse(
  readFileSync("tests/fixtures/nist-ml-dsa-65-sigver.json", "utf8"),
) as {
  tests: {
    tcId: number;
    testPassed: boolean;
    reason: string;
    pk: string;
    message: string;
    context: string;
    signature: string;
  }[];
};
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));

const agent = ephemeralAgentIdentity();
const context = {
  origin: "https://app.example",
  profileId: "11111111-1111-4111-8111-111111111111",
  idempotencyKey: "22222222-2222-4222-8222-222222222222",
};
const proposal: StrategyProposalDraft = {
  kind: "research-only",
  market: "stablecoins",
  title: "Watch vault settlement",
  rationale: "Track how quickly the keeper settles confidential batches.",
  researchReferences: [
    {
      source: "Zama registry",
      url: "https://github.com/zama-ai/protocol-registry",
      observedAt: "2026-12-23T06:00:00Z",
      summary: "The vault is listed with both batchers.",
    },
  ],
  expiresAt: 1_800_000_000,
  publicFallback: false,
};

describe("ML-DSA-65 verification", () => {
  it.each(nist.tests)("matches NIST ACVP case $tcId: $reason", (test) => {
    expect(
      ml_dsa65.verify(
        bytes(test.signature),
        bytes(test.message),
        bytes(test.pk),
        {
          context: bytes(test.context),
        },
      ),
    ).toBe(test.testPassed);
  });

  it("covers both accepted and rejected NIST cases", () => {
    const passed = nist.tests.filter((test) => test.testPassed).length;
    expect(passed).toBeGreaterThan(0);
    expect(passed).toBeLessThan(nist.tests.length);
  });

  it("accepts only the exact message, key and signature", () => {
    const { message } = proposalAttestation(context, proposal);
    const signature = agent.sign(message);
    expect(verifyAgentSignature(agent.publicKey, message, signature)).toBe(
      true,
    );
    expect(
      verifyAgentSignature(agent.publicKey, `${message}\n`, signature),
    ).toBe(false);
    const flipped = signature.slice();
    flipped[100] ^= 1;
    expect(verifyAgentSignature(agent.publicKey, message, flipped)).toBe(false);
    expect(
      verifyAgentSignature(
        ephemeralAgentIdentity().publicKey,
        message,
        signature,
      ),
    ).toBe(false);
    // A signature made under another protocol's context string is refused.
    expect(
      verifyAgentSignature(
        agent.publicKey,
        message,
        agent.sign(message, "other-protocol"),
      ),
    ).toBe(false);
  });

  it("returns false for malformed lengths instead of throwing", () => {
    const signature = agent.sign("x");
    expect(verifyAgentSignature(new Uint8Array(), "x", signature)).toBe(false);
    expect(verifyAgentSignature(agent.publicKey, "x", new Uint8Array(5))).toBe(
      false,
    );
    expect(
      verifyAgentSignature(agent.publicKey, "x", signature.subarray(1)),
    ).toBe(false);
  });
});

describe("agent public keys", () => {
  it("round-trips a PEM key, with LF or CRLF line endings", () => {
    for (const pem of [
      agent.publicKeyPem,
      agent.publicKeyPem.replaceAll("\n", "\r\n"),
    ]) {
      const parsed = parseAgentPublicKey(pem);
      expect(parsed.ok && Buffer.from(parsed.publicKey)).toEqual(
        Buffer.from(agent.publicKey),
      );
      expect(parsed.ok && parsed.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("refuses private keys, other algorithms and damaged input", () => {
    const label = "PRIVATE KEY";
    expect(
      parseAgentPublicKey(
        `-----BEGIN ${label}-----\nAAAA\n-----END ${label}-----`,
      ),
    ).toEqual({ ok: false, reason: "PRIVATE_KEY_REFUSED" });
    const der = Buffer.from(
      agent.publicKeyPem.split("\n").slice(1, -2).join(""),
      "base64",
    );
    const pem = (value: Buffer) =>
      `-----BEGIN PUBLIC KEY-----\n${value.toString("base64")}\n-----END PUBLIC KEY-----\n`;
    const mlDsa87 = Buffer.from(der);
    mlDsa87[16] = 0x13; // same shape, different algorithm identifier
    for (const bad of [
      "",
      "not a key",
      pem(der.subarray(0, -1)),
      pem(Buffer.concat([der, Buffer.from([0])])),
      pem(mlDsa87),
      agent.publicKeyPem + agent.publicKeyPem,
    ])
      expect(parseAgentPublicKey(bad)).toEqual({
        ok: false,
        reason: "INVALID_PUBLIC_KEY",
      });
  });

  it("decodes only canonical base64", () => {
    expect(decodeBase64("AAA=")).toEqual(new Uint8Array([0, 0]));
    for (const bad of ["AAB=", "AAA", "A A=", "====", "AA-_"])
      expect(decodeBase64(bad)).toBeNull();
  });
});

describe("attestation text", () => {
  it("binds server, profile, retry key and every proposal field", () => {
    const base = proposalAttestation(context, proposal).message;
    const variants = [
      proposalAttestation(
        { ...context, origin: "https://evil.example" },
        proposal,
      ),
      proposalAttestation(
        { ...context, profileId: "33333333-3333-4333-8333-333333333333" },
        proposal,
      ),
      proposalAttestation(
        { ...context, idempotencyKey: "44444444-4444-4444-8444-444444444444" },
        proposal,
      ),
      ...Object.keys(proposal).map((key) =>
        proposalAttestation(context, {
          ...proposal,
          [key]: "changed",
        } as never),
      ),
    ].map((item) => item.message);
    expect(new Set([base, ...variants]).size).toBe(variants.length + 1);
  });

  it("does not depend on key order", () => {
    const reversed = Object.fromEntries(Object.entries(proposal).reverse());
    expect(canonicalJson(reversed)).toBe(canonicalJson(proposal));
  });

  it("strictly validates the submitted signature", () => {
    const signature = Buffer.from(agent.sign("x")).toString("base64");
    const valid = { algorithm: "ML-DSA-65", signature };
    expect(agentProvenanceSchema.safeParse(valid).success).toBe(true);
    for (const bad of [
      { ...valid, algorithm: "ML-DSA-44" },
      { ...valid, algorithm: "none" },
      { ...valid, signature: signature.slice(4) },
      { ...valid, publicKey: "anything" },
    ])
      expect(agentProvenanceSchema.safeParse(bad).success).toBe(false);
    expect(
      hostedProposalSubmissionSchema.safeParse({
        idempotencyKey: context.idempotencyKey,
        proposal,
        provenance: valid,
        amount: "1",
      }).success,
    ).toBe(false);
  });
});

describe("quantum privacy posture", () => {
  it("places every inventory entry once and never overclaims", () => {
    const posture = quantumPrivacyPosture();
    const ids = Object.values(posture.groups).flatMap((group) =>
      group.map((item) => item.id),
    );
    expect(ids.sort()).toEqual(
      CRYPTO_INVENTORY.map((entry) => entry.id).sort(),
    );
    expect(posture.quantumSafe).toBe(false);
    expect(posture.executionAllowed).toBe(false);
    expect(posture.groups.exposed.map((item) => item.id)).toContain(
      "ethereum-transactions",
    );
    expect(posture.groups.resistant.map((item) => item.id)).toContain(
      "agent-proposal-signature",
    );
  });
});
