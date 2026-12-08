"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection } from "wagmi";

export type OwnerPhase =
  "connect" | "loading" | "sign-in" | "unavailable" | "ready";

/**
 * Fetch an owner-scoped JSON route for the connected wallet. Data is shown
 * only while the response's owner matches the connected wallet and chain;
 * a 401 means "sign in", any other failure means "unavailable" (never a
 * substitute or sample record).
 */
export function useOwnerJson<
  T extends { owner: { address: string; chainId: number } },
>(path: string) {
  const { address, chainId, isConnected } = useConnection();
  const [phase, setPhase] = useState<OwnerPhase>("loading");
  const [data, setData] = useState<T | null>(null);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((r) => r + 1), []);
  useEffect(() => {
    void revision;
    if (!isConnected || !address || chainId === undefined) {
      setData(null);
      setPhase("connect");
      return;
    }
    const controller = new AbortController();
    setPhase((p) => (p === "ready" ? p : "loading"));
    (async () => {
      const res = await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        setData(null);
        setPhase("sign-in");
        return;
      }
      if (!res.ok) throw new Error("UNAVAILABLE");
      const body = (await res.json()) as T;
      if (controller.signal.aborted) return;
      setData(body);
      setPhase("ready");
    })().catch(() => {
      if (!controller.signal.aborted) {
        setData(null);
        setPhase("unavailable");
      }
    });
    return () => controller.abort();
  }, [address, chainId, isConnected, path, revision]);
  const visible =
    phase === "ready" &&
    data &&
    address &&
    data.owner.address.toLowerCase() === address.toLowerCase() &&
    data.owner.chainId === chainId
      ? data
      : null;
  return {
    phase: (visible
      ? "ready"
      : phase === "ready"
        ? "sign-in"
        : phase) as OwnerPhase,
    data: visible,
    reload,
  };
}
