import type { NextConfig } from "next";

/** Origin of a configured URL, or null when it is missing or not http(s). */
function origin(value: string | undefined, fallback: string): string | null {
  try {
    const url = new URL(value || fallback);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * Content Security Policy. Compatible with the Zama SDK (encrypt worker
 * spawned from a same-origin URL or a blob: URL, WASM compiled in-browser,
 * relayer calls to the official Sepolia relayer) and the injected wallet
 * connector (the extension talks to the page via postMessage, which CSP does
 * not restrict). Inline scripts are needed by Next.js hydration without
 * nonces; eval is allowed only in `next dev`.
 */
export const ZAMA_TESTNET_KEY_ORIGIN =
  "https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com";

export function contentSecurityPolicy(
  env: Record<string, string | undefined> = process.env,
) {
  const dev = env.NODE_ENV === "development";
  const connect = [
    "'self'",
    "https://relayer.testnet.zama.org",
    // Zama's public testnet bucket: the relayer's /v2/keyurl points the SDK
    // here for the FHE public key and CRS that in-browser encryption needs
    // (observed 2026-12-23). Re-check if Zama moves its key material.
    ZAMA_TESTNET_KEY_ORIGIN,
    origin(
      env.NEXT_PUBLIC_SEPOLIA_RPC_URL,
      "https://ethereum-sepolia-rpc.publicnode.com",
    ),
    origin(env.NEXT_PUBLIC_LOCAL_RPC_URL, "http://127.0.0.1:8545"),
    ...(dev ? ["ws:", "wss:"] : []),
  ].filter((v): v is string => Boolean(v));
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:${dev ? " 'unsafe-eval'" : ""}`,
    "worker-src 'self' blob:",
    `connect-src ${[...new Set(connect)].join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

const config: NextConfig = {
  transpilePackages: ["@prigenfi/shared", "@prigenfi/sdk", "@prigenfi/zama"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy() },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};
export default config;
