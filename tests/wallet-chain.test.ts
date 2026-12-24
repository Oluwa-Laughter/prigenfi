import { describe, expect, it } from "vitest";
import { parseWalletChainId } from "../apps/web/src/lib/wallet-chain";

describe("wallet chain re-check before signing", () => {
  it("reads Sepolia and other chains from eth_chainId", () => {
    expect(parseWalletChainId("0xaa36a7")).toBe(11155111);
    expect(parseWalletChainId("0x1")).toBe(1);
    expect(parseWalletChainId("0x7A69")).toBe(31337);
  });
  it("treats malformed answers as unknown, so nothing is signed", () => {
    for (const bad of [
      undefined,
      null,
      1,
      "1",
      "0x",
      "0xzz",
      "aa36a7",
      "0x" + "f".repeat(17),
    ])
      expect(parseWalletChainId(bad)).toBeNull();
  });
});
