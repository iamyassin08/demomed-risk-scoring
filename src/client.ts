/**
 * DemoMed API client: pagination, retries for 429/5xx and malformed bodies.
 * `fetch` and `sleep` are injectable so tests can run against a mock with no real waiting.
 */
import type { RawPatient } from "./scoring.js";

export interface ClientOptions {
  apiKey: string;
  baseUrl?: string;
  pageSize?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Pause between successful page requests, to stay under the rate limit. */
  pageDelayMs?: number;
  maxPages?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const DEFAULT_BASE_URL = "https://assessment.ksensetech.com/api";

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface PageResult {
  patients: RawPatient[];
  hasNext: boolean | undefined;
  totalPages: number | undefined;
  total: number | undefined;
}

/** Reads one page body, tolerating a few shapes. Returns null if there is no patient array. */
export function parsePageBody(body: unknown): PageResult | null {
  if (body === null || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  const candidate = obj.data ?? obj.patients ?? obj.results;
  if (!Array.isArray(candidate)) return null;

  const pagination = (obj.pagination ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  return {
    patients: candidate.filter((p): p is RawPatient => p !== null && typeof p === "object"),
    hasNext: typeof pagination.hasNext === "boolean" ? pagination.hasNext : undefined,
    totalPages: num(pagination.totalPages),
    total: num(pagination.total),
  };
}

function retryAfterMs(res: Response): number | undefined {
  const header = res.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

export class DemoMedClient {
  private readonly o: Required<Omit<ClientOptions, "apiKey">> & { apiKey: string };

  constructor(options: ClientOptions) {
    if (!options.apiKey) throw new Error("An API key is required");
    this.o = {
      baseUrl: DEFAULT_BASE_URL,
      pageSize: 20,
      maxRetries: 6,
      baseDelayMs: 500,
      maxDelayMs: 10_000,
      pageDelayMs: 300,
      maxPages: 100,
      fetchImpl: globalThis.fetch.bind(globalThis),
      sleep: defaultSleep,
      log: () => {},
      // Drop undefined values so they don't override the defaults above.
      ...(Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as ClientOptions),
      apiKey: options.apiKey,
    };
  }

  private backoff(attempt: number, hint?: number): number {
    if (hint !== undefined) return Math.min(hint, this.o.maxDelayMs);
    const exp = this.o.baseDelayMs * 2 ** attempt;
    const jitter = Math.random() * this.o.baseDelayMs;
    return Math.min(exp + jitter, this.o.maxDelayMs);
  }

  /** GETs one page, retrying on 429, 5xx, network errors and bodies with no patient array. */
  async fetchPage(page: number): Promise<PageResult> {
    const url = `${this.o.baseUrl}/patients?page=${page}&limit=${this.o.pageSize}`;
    let lastProblem = "";

    for (let attempt = 0; attempt <= this.o.maxRetries; attempt++) {
      let delayHint: number | undefined;
      try {
        const res = await this.o.fetchImpl(url, { headers: { "x-api-key": this.o.apiKey } });
        if (res.ok) {
          const parsed = parsePageBody(await res.json().catch(() => null));
          if (parsed) return parsed;
          lastProblem = "response had no patient array";
        } else if (RETRYABLE_STATUS.has(res.status)) {
          lastProblem = `HTTP ${res.status}`;
          delayHint = retryAfterMs(res);
        } else {
          // 400/401/403/404: retrying will not help.
          throw new ApiError(`GET ${url} failed with HTTP ${res.status}`, res.status);
        }
      } catch (err) {
        if (err instanceof ApiError) throw err;
        lastProblem = `network error: ${(err as Error).message}`;
      }

      if (attempt < this.o.maxRetries) {
        const wait = this.backoff(attempt, delayHint);
        this.o.log(`page ${page}: ${lastProblem}, retry ${attempt + 1}/${this.o.maxRetries} in ${Math.round(wait)}ms`);
        await this.o.sleep(wait);
      }
    }
    throw new ApiError(`GET ${url} still failing after ${this.o.maxRetries} retries (${lastProblem})`);
  }

  /** Walks every page and returns unique patients (first occurrence wins). */
  async fetchAllPatients(): Promise<{ patients: RawPatient[]; reportedTotal?: number }> {
    const byId = new Map<string, RawPatient>();
    let reportedTotal: number | undefined;

    for (let page = 1; page <= this.o.maxPages; page++) {
      const result = await this.fetchPage(page);
      reportedTotal ??= result.total;

      for (const p of result.patients) {
        const id = p.patient_id;
        if (typeof id !== "string" || id.trim() === "") {
          this.o.log(`page ${page}: skipped a record with no patient_id`);
          continue;
        }
        if (!byId.has(id)) byId.set(id, p);
      }

      const done =
        result.patients.length === 0 ||
        result.hasNext === false ||
        (result.totalPages !== undefined && page >= result.totalPages);
      if (done) break;
      await this.o.sleep(this.o.pageDelayMs);
    }

    const patients = [...byId.values()];
    if (reportedTotal !== undefined && patients.length !== reportedTotal) {
      this.o.log(`warning: API reported ${reportedTotal} patients but ${patients.length} were collected`);
    }
    return { patients, reportedTotal };
  }

  async submit(body: unknown): Promise<unknown> {
    const res = await this.o.fetchImpl(`${this.o.baseUrl}/submit-assessment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": this.o.apiKey },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(`Submission failed with HTTP ${res.status}: ${text}`, res.status);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}
