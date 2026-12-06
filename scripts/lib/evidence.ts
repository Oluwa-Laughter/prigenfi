/**
 * Evidence files under docs/evidence are history, not scratch output.
 * Verification scripts print their results by default and write evidence only
 * when the operator passes --write-evidence; writes merge with the existing
 * file so that earlier provenance is never silently dropped.
 */
export const WRITE_EVIDENCE_FLAG = "--write-evidence";

export function wantsEvidenceWrite(argv: readonly string[]): boolean {
  return argv.includes(WRITE_EVIDENCE_FLAG);
}

type AddressRecord = { address: string; [key: string]: unknown };

/**
 * Current results first; every previous record whose address is absent from
 * the current run is kept under `retainedRecords`, unchanged (it still carries
 * its own blockNumber/verifiedAt), with the date it stopped being re-observed.
 */
export function mergeAddressEvidence<T extends AddressRecord>(
  previous:
    | { results?: AddressRecord[]; retainedRecords?: AddressRecord[] }
    | null
    | undefined,
  current: { results: T[]; [key: string]: unknown },
  observedAt: string,
): { results: T[]; retainedRecords: AddressRecord[]; [key: string]: unknown } {
  const seen = new Set(current.results.map((r) => r.address.toLowerCase()));
  const retained = new Map<string, AddressRecord>();
  for (const record of previous?.retainedRecords ?? [])
    if (!seen.has(record.address.toLowerCase()))
      retained.set(record.address.toLowerCase(), record);
  for (const record of previous?.results ?? [])
    if (!seen.has(record.address.toLowerCase()))
      retained.set(record.address.toLowerCase(), {
        ...record,
        notReobservedSince: observedAt,
      });
  return { ...current, retainedRecords: [...retained.values()] };
}

type Observation = { measuredAt: string; [key: string]: unknown };

/**
 * The new observation replaces the top level; the previous top-level
 * observation (without its own history) is appended to `history`.
 */
export function appendObservationHistory<T extends Observation>(
  previous: (Observation & { history?: Observation[] }) | null | undefined,
  current: T,
): T & { history: Observation[] } {
  if (!previous) return { ...current, history: [] };
  const { history = [], ...prior } = previous;
  return { ...current, history: [...history, prior as Observation] };
}

export async function readJsonIfPresent<T>(
  path: string,
  read: (path: string) => Promise<string>,
): Promise<T | null> {
  try {
    return JSON.parse(await read(path)) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
