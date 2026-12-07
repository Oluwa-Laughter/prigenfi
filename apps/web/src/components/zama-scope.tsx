"use client";
import { useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { createConfig } from "@zama-fhe/react-sdk/wagmi";
import { MemoryStorage } from "@zama-fhe/sdk";
import { sepolia as fheSepolia } from "@zama-fhe/sdk/chains";
import { web } from "@zama-fhe/sdk/web";
import { wagmiConfig, sepoliaRpc } from "./providers";

/**
 * One isolated Zama SDK scope: in-memory key and permit storage, a one-day
 * permit lifetime, the official Sepolia relayer, and a private query cache
 * cleared on unmount. Credentials are cleared on wallet change (the SDK
 * default `clearCredentialsOnWalletChange: true`, kept on purpose).
 */
export function ZamaScope({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { retry: 1, gcTime: 0 } } }),
  );
  const [config] = useState(() =>
    createConfig({
      wagmiConfig,
      chains: [{ ...fheSepolia, network: sepoliaRpc }],
      relayers: { [fheSepolia.id]: web() },
      storage: new MemoryStorage(),
      permitStorage: new MemoryStorage(),
      permitTTL: 1,
    }),
  );
  useEffect(
    () => () => {
      queryClient.clear();
    },
    [queryClient],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <ZamaProvider config={config}>{children}</ZamaProvider>
    </QueryClientProvider>
  );
}
