import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CRYPTO_INVENTORY,
  summarizePostQuantumReadiness,
} from "../packages/shared/src/crypto-inventory";

const ROOT = process.cwd();

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (
      ["node_modules", "generated", ".next", "out", "cache"].includes(
        entry.name,
      )
    )
      continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sourceFiles(full)));
    else if (/\.(ts|tsx|sol)$/.test(entry.name)) out.push(relative(ROOT, full));
  }
  return out;
}

// Call sites that create, verify or derive keys, signatures, ciphertexts or secrets.
const CRYPTO_CALL =
  /createHash\(|createHmac\(|createCipheriv\(|randomBytes\(|recoverMessageAddress|verifyMessage\(|verifyTypedData\(|SignerECDSA|MultiSignerERC7913|ECDSA\.recover|ml_dsa\d+|ml_kem\d+|slh_dsa/;

describe("cryptographic inventory", () => {
  it("has unique ids and evidence that exists in the repository", async () => {
    const ids = CRYPTO_INVENTORY.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of CRYPTO_INVENTORY) {
      if (entry.evidence.kind !== "repo") continue;
      const text = await readFile(join(ROOT, entry.evidence.file), "utf8");
      expect(text, `${entry.id} evidence drifted`).toContain(
        entry.evidence.contains,
      );
    }
  });

  it("covers every cryptographic call site in product code", async () => {
    const files = [
      ...(await sourceFiles(join(ROOT, "apps/web/src"))),
      ...(await sourceFiles(join(ROOT, "packages"))),
      ...(await sourceFiles(join(ROOT, "services"))),
      ...(await sourceFiles(join(ROOT, "contracts/src"))),
    ];
    // Files whose primitive is already inventoried under another entry's evidence.
    const sharedPrimitiveFiles = new Set([
      "apps/web/src/app/api/agents/[id]/access-key/route.ts", // session-token
      "apps/web/src/lib/agent-accounts/mcp.ts", // session-token
      "apps/web/src/lib/jobs/prigenfi-agent.ts", // proposal-request-hash
      "packages/shared/src/crypto-inventory.ts",
    ]);
    const inventoried = new Set(
      CRYPTO_INVENTORY.flatMap((entry) =>
        entry.evidence.kind === "repo" ? [entry.evidence.file] : [],
      ),
    );
    const uncovered: string[] = [];
    for (const file of files) {
      if ((await stat(join(ROOT, file))).size > 500_000) continue;
      const text = await readFile(join(ROOT, file), "utf8");
      if (!CRYPTO_CALL.test(text)) continue;
      if (inventoried.has(file) || sharedPrimitiveFiles.has(file)) continue;
      uncovered.push(file);
    }
    expect(uncovered, "add these files to CRYPTO_INVENTORY").toEqual([]);
  });

  it("never claims quantum resistance for Shor-breakable primitives", () => {
    for (const entry of CRYPTO_INVENTORY) {
      if (
        /ECDSA|secp256k1|P-256|RSA|X25519/.test(entry.primitive) &&
        !/ML-KEM/.test(entry.primitive)
      ) {
        expect(entry.status, entry.id).not.toMatch(/^quantum-resistant/);
      }
    }
  });

  it("summarises readiness honestly", () => {
    const summary = summarizePostQuantumReadiness();
    expect(summary.total).toBe(CRYPTO_INVENTORY.length);
    expect(summary.prigenfiActionable).toEqual(["account-prototype-owner"]);
    expect(summary.externalDependencies).toEqual(
      expect.arrayContaining([
        "siwe-eoa-signature",
        "ethereum-transactions",
        "zama-kms-coprocessor-attestations",
        "zama-input-proofs",
      ]),
    );
    expect(summary.harvestNowDecryptLater).toEqual(
      expect.arrayContaining(["zama-tfhe-ciphertexts", "transport-tls"]),
    );
    // Crypto-agile is not the same as post-quantum.
    expect(summary.byStatus["crypto-agile"]).toBeGreaterThan(0);
  });

  it("matches the vendor evidence shipped in installed dependencies", async () => {
    const pnpmDir = join(ROOT, "node_modules/.pnpm");
    const fhevm = (await readdir(pnpmDir)).find((name) =>
      name.startsWith("@fhevm+sdk@"),
    );
    expect(fhevm).toBeDefined();
    const base = join(pnpmDir, fhevm as string, "node_modules/@fhevm/sdk/_esm");
    const kms = await readFile(join(base, "wasm/tkms/KmsLibApi.d.ts"), "utf8");
    expect(kms).toContain("PublicEncKeyMlKem512");
    const signers = await readFile(
      join(base, "core/utils-p/runtime/recoverSigners.js"),
      "utf8",
    );
    expect(signers).toContain("recoverTypedDataAddress");
    expect(signers).toContain("assertIsBytes65HexArray");
  });
});
