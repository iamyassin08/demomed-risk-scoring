import { describe, expect, it, vi } from "vitest";
import { ApiError, DemoMedClient, parsePageBody } from "../src/client.js";

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A fake fetch that answers each URL from its own queue of replies, in order. */
function mockApi(routes: Record<string, Reply[]>) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    expect(new Headers(init?.headers).get("x-api-key")).toBe("test-key");
    const page = new URL(url).searchParams.get("page") ?? "";
    const queue = routes[page];
    if (!queue || queue.length === 0) throw new Error(`unexpected request: ${url}`);
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    if (reply instanceof Error) throw reply;
    return json(reply.status, reply.body ?? {}, reply.headers);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const page = (ids: string[], p: number, totalPages: number, extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    data: ids.map((id) => ({ patient_id: id })),
    pagination: { page: p, limit: ids.length, total: 5, totalPages, hasNext: p < totalPages, ...extra },
  },
});

function client(fetchImpl: typeof fetch, overrides = {}) {
  const sleep = vi.fn(async (_ms: number) => {});
  return {
    sleep,
    c: new DemoMedClient({ apiKey: "test-key", baseUrl: "https://mock/api", fetchImpl, sleep, ...overrides }),
  };
}

describe("pagination", () => {
  it("walks every page until hasNext is false", async () => {
    const { fetchImpl, calls } = mockApi({
      "1": [page(["P1", "P2"], 1, 3)],
      "2": [page(["P3", "P4"], 2, 3)],
      "3": [page(["P5"], 3, 3)],
    });
    const { patients, reportedTotal } = await client(fetchImpl).c.fetchAllPatients();
    expect(patients.map((p) => p.patient_id)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    expect(reportedTotal).toBe(5);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain("limit=20");
  });

  it("stops at an empty page when pagination info is missing", async () => {
    const { fetchImpl, calls } = mockApi({
      "1": [{ status: 200, body: { data: [{ patient_id: "P1" }] } }],
      "2": [{ status: 200, body: { data: [] } }],
    });
    const { patients } = await client(fetchImpl).c.fetchAllPatients();
    expect(patients).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it("drops duplicates and records without a patient_id", async () => {
    const { fetchImpl } = mockApi({
      "1": [{ status: 200, body: { data: [{ patient_id: "P1" }, { name: "no id" }], pagination: { hasNext: true } } }],
      "2": [{ status: 200, body: { data: [{ patient_id: "P1", age: 99 }, { patient_id: "P2" }], pagination: { hasNext: false } } }],
    });
    const { patients } = await client(fetchImpl).c.fetchAllPatients();
    expect(patients).toEqual([{ patient_id: "P1" }, { patient_id: "P2" }]);
  });
});

describe("retries", () => {
  it("retries a 429 and waits for Retry-After", async () => {
    const { fetchImpl, calls } = mockApi({
      "1": [{ status: 429, headers: { "retry-after": "2" } }, page(["P1"], 1, 1)],
    });
    const { c, sleep } = client(fetchImpl);
    const { patients } = await c.fetchAllPatients();
    expect(patients).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it.each([500, 502, 503, 504])("retries HTTP %i", async (status) => {
    const { fetchImpl, calls } = mockApi({ "1": [{ status }, { status }, page(["P1"], 1, 1)] });
    const { patients } = await client(fetchImpl).c.fetchAllPatients();
    expect(patients).toHaveLength(1);
    expect(calls).toHaveLength(3);
  });

  it("retries network errors", async () => {
    const { fetchImpl } = mockApi({ "1": [new TypeError("fetch failed"), page(["P1"], 1, 1)] });
    const { patients } = await client(fetchImpl).c.fetchAllPatients();
    expect(patients).toHaveLength(1);
  });

  it("retries a 200 whose body has no patient array", async () => {
    const { fetchImpl, calls } = mockApi({
      "1": [{ status: 200, body: { message: "oops" } }, page(["P1"], 1, 1)],
    });
    await client(fetchImpl).c.fetchAllPatients();
    expect(calls).toHaveLength(2);
  });

  it("uses growing backoff delays", async () => {
    const { fetchImpl } = mockApi({ "1": [{ status: 503 }, { status: 503 }, { status: 503 }, page(["P1"], 1, 1)] });
    const { c, sleep } = client(fetchImpl, { baseDelayMs: 100 });
    await c.fetchAllPatients();
    const delays = sleep.mock.calls.map(([ms]) => ms);
    expect(delays[0]).toBeGreaterThanOrEqual(100);
    expect(delays[1]).toBeGreaterThanOrEqual(200);
    expect(delays[2]).toBeGreaterThanOrEqual(400);
  });

  it("gives up after maxRetries", async () => {
    const { fetchImpl, calls } = mockApi({ "1": [{ status: 503 }] });
    await expect(client(fetchImpl, { maxRetries: 3 }).c.fetchAllPatients()).rejects.toThrow(/after 3 retries/);
    expect(calls).toHaveLength(4);
  });

  it("does not retry a 401", async () => {
    const { fetchImpl, calls } = mockApi({ "1": [{ status: 401 }] });
    await expect(client(fetchImpl).c.fetchAllPatients()).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });
});

describe("parsePageBody", () => {
  it("accepts the patient array under data, patients or results", () => {
    for (const key of ["data", "patients", "results"]) {
      expect(parsePageBody({ [key]: [{ patient_id: "P1" }] })?.patients).toHaveLength(1);
    }
  });

  it.each([[null], ["text"], [{}], [{ data: "not an array" }]])("rejects %j", (body) => {
    expect(parsePageBody(body)).toBeNull();
  });
});

describe("submit", () => {
  it("POSTs the alert lists once, without retrying", async () => {
    const fetchImpl = vi.fn(async () => json(500, { error: "boom" })) as unknown as typeof fetch;
    const { c } = client(fetchImpl);
    await expect(c.submit({ high_risk_patients: [] })).rejects.toThrow(/HTTP 500/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("options", () => {
  it("falls back to the default base URL when baseUrl is undefined", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return json(200, { data: [] });
    }) as typeof fetch;
    const c = new DemoMedClient({ apiKey: "test-key", baseUrl: undefined, fetchImpl, sleep: async () => {} });
    await c.fetchAllPatients();
    expect(calls[0]).toMatch(/^https:\/\/assessment\.ksensetech\.com\/api\/patients\?/);
  });
});
