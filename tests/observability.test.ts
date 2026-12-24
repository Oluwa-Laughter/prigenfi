import { describe, expect, it } from "vitest";
import {
  errorCode,
  logEvent,
  redactLogFields,
  redactLogString,
  reportError,
  setLogSink,
} from "../apps/web/src/lib/observability/log";
import {
  readinessReport,
  WORKER_STALE_SECONDS,
} from "../apps/web/src/lib/observability/health";

const ADDRESS = "0x667a1234567890abcdef1234567890abcdefa0f2";
const SIG = `0x${"ab".repeat(65)}`;
const KEY = `0x${"cd".repeat(32)}`;

describe("structured logs", () => {
  it("redacts every PrigenFi credential prefix inside free text", () => {
    const hex = "ab".repeat(32);
    for (const token of [
      `pfa_${hex}`,
      `pfr_${hex}`,
      `pfw_${hex}`,
      `pfc_${hex.slice(0, 32)}`,
      "prf_abcdefghijklmnop",
    ]) {
      const out = redactLogString(`failed for ${token} now`);
      expect(out).not.toContain(token);
      expect(out).toContain("[credential]");
    }
  });
  it("drops sensitive keys and shortens addresses, hashes and signatures", () => {
    const out = JSON.stringify(
      redactLogFields({
        amount: "12.5",
        balance: 3,
        token: "prf_abcdefghijklmnop",
        signature: SIG,
        owner: ADDRESS,
        note: `sent by ${ADDRESS} sig ${SIG} key ${KEY} via https://rpc.example/v3/SECRET Bearer abc.def`,
        nested: { privateKey: KEY, count: 4 },
        count: 7,
      }),
    );
    for (const leak of [
      "12.5",
      "prf_abcdefghijklmnop",
      ADDRESS,
      SIG,
      KEY,
      "rpc.example",
      "SECRET",
      "abc.def",
    ])
      expect(out).not.toContain(leak);
    expect(out).toContain("0x667a…a0f2");
    expect(out).toContain('"count":7');
  });

  it("writes one JSON line per event through the sink", () => {
    const lines: string[] = [];
    setLogSink((_, line) => lines.push(line));
    logEvent("info", "worker.tick", { succeeded: 2, wallet: ADDRESS });
    setLogSink(null);
    const parsed = JSON.parse(lines[0] as string);
    expect(parsed).toMatchObject({
      level: "info",
      event: "worker.tick",
      succeeded: 2,
    });
    expect(lines[0]).not.toContain(ADDRESS);
  });

  it("turns errors into short codes, never messages", () => {
    expect(
      errorCode(Object.assign(new Error("x"), { code: "ECONNREFUSED" })),
    ).toBe("ECONNREFUSED");
    expect(errorCode(new Error("RPC_UNAVAILABLE"))).toBe("RPC_UNAVAILABLE");
    expect(errorCode(new Error("connect to postgres://u:p@h/db failed"))).toBe(
      "Error",
    );
    expect(redactLogString("x".repeat(500)).length).toBeLessThanOrEqual(200);
  });
});

describe("optional error reporting", () => {
  it("is off without an https PRIGENFI_ERROR_REPORT_URL", async () => {
    setLogSink(() => {});
    let calls = 0;
    const post = (async () => {
      calls++;
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    expect(await reportError("e", new Error("boom"), {}, post)).toBe(false);
    expect(
      await reportError(
        "e",
        new Error("boom"),
        { PRIGENFI_ERROR_REPORT_URL: "http://x.example" },
        post,
      ),
    ).toBe(false);
    expect(calls).toBe(0);
    setLogSink(null);
  });

  it("sends only event, code, service and time", async () => {
    setLogSink(() => {});
    let body = "";
    const post = (async (_url: unknown, init?: RequestInit) => {
      body = String(init?.body);
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const ok = await reportError(
      "api.unexpected_error",
      new Error(`failed for ${ADDRESS} at https://rpc.example/key`),
      { PRIGENFI_ERROR_REPORT_URL: "https://errors.example/ingest" },
      post,
    );
    setLogSink(null);
    expect(ok).toBe(true);
    expect(Object.keys(JSON.parse(body)).sort()).toEqual([
      "code",
      "event",
      "service",
      "time",
    ]);
    expect(body).not.toContain(ADDRESS);
    expect(body).not.toContain("rpc.example");
  });
});

type FakeRow = Record<string, unknown>;
function fakeSql(rows: {
  schema?: boolean;
  queue?: FakeRow;
  beat?: FakeRow | null;
  fail?: boolean;
}) {
  return ((strings: TemplateStringsArray) => {
    const text = strings.join("?");
    if (rows.fail)
      return Promise.reject(
        new Error("connect ECONNREFUSED postgres://secret"),
      );
    if (text.includes("to_regclass"))
      return Promise.resolve([{ present: rows.schema ?? true }]);
    if (text.includes("FROM prigenfi_jobs"))
      return Promise.resolve([
        rows.queue ?? { queued: 0, running: 0, dead: 0, oldest_due: null },
      ]);
    if (text.includes("heartbeats"))
      return Promise.resolve(rows.beat ? [rows.beat] : []);
    return Promise.resolve([]);
  }) as never;
}
const now = new Date("2026-12-23T12:00:00Z");
const ago = (s: number) => new Date(now.getTime() - s * 1000);

describe("readiness report", () => {
  it("is ok when everything answers", async () => {
    const report = await readinessReport({
      sql: fakeSql({ beat: { last_tick_at: ago(20), last_ok: true } }),
      sepoliaChainId: async () => 11155111,
      now: () => now,
    });
    expect(report.status).toBe("ok");
    expect(report.checks.worker.lastTickSecondsAgo).toBe(20);
    expect(report.executionAllowed).toBe(false);
  });

  it("is down without a database and never leaks error text", async () => {
    const report = await readinessReport({
      sql: fakeSql({ fail: true }),
      sepoliaChainId: async () => {
        throw new Error("fetch failed https://rpc.example/v3/KEY");
      },
      now: () => now,
    });
    expect(report.status).toBe("down");
    const text = JSON.stringify(report);
    for (const leak of ["rpc.example", "KEY", "postgres", "ECONNREFUSED"])
      expect(text).not.toContain(leak);
    expect(
      (
        await readinessReport({
          sql: null,
          sepoliaChainId: null,
          now: () => now,
        })
      ).status,
    ).toBe("down");
  });

  it("is degraded for a stale worker, dead jobs, a lagging queue, old schema or wrong chain", async () => {
    const cases = [
      { beat: { last_tick_at: ago(WORKER_STALE_SECONDS + 1), last_ok: true } },
      { beat: null },
      {
        beat: { last_tick_at: ago(5), last_ok: true },
        queue: { queued: 1, running: 0, dead: 2, oldest_due: null },
      },
      {
        beat: { last_tick_at: ago(5), last_ok: true },
        queue: { queued: 3, running: 0, dead: 0, oldest_due: ago(900) },
      },
      { beat: { last_tick_at: ago(5), last_ok: true }, schema: false },
    ];
    for (const rows of cases) {
      const report = await readinessReport({
        sql: fakeSql(rows),
        sepoliaChainId: async () => 11155111,
        now: () => now,
      });
      expect(report.status, JSON.stringify(rows)).toBe("degraded");
    }
    const wrongChain = await readinessReport({
      sql: fakeSql({ beat: { last_tick_at: ago(5), last_ok: true } }),
      sepoliaChainId: async () => 1,
      now: () => now,
    });
    expect(wrongChain.checks.sepoliaRpc.status).toBe("down");
    expect(wrongChain.status).toBe("degraded");
  });

  it("times out a hanging RPC", async () => {
    const report = await readinessReport({
      sql: fakeSql({ beat: { last_tick_at: ago(5), last_ok: true } }),
      sepoliaChainId: () => new Promise(() => {}),
      now: () => now,
      timeoutMs: 50,
    });
    expect(report.checks.sepoliaRpc.status).toBe("down");
  });
});
