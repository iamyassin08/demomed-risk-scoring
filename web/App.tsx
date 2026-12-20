import { useEffect, useMemo, useState } from "react";

// Mirrors Report in src/report.ts (kept local so the browser build needs no Node types).
interface Row {
  patientId: string;
  age: unknown;
  bloodPressure: unknown;
  rawTemperature: unknown;
  bpScore: number;
  tempScore: number;
  ageScore: number;
  totalScore: number;
  temperature: number | null;
  invalidFields: string[];
}
interface Report {
  fetchedAt: string;
  reportedTotal: number | null;
  rows: Row[];
  alerts: { high_risk_patients: string[]; fever_patients: string[]; data_quality_issues: string[] };
}

type Filter = "all" | "high" | "fever" | "dq";
type SortKey = "patientId" | "totalScore";

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

export function App() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("totalScore");

  async function load(refresh = false) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/report${refresh ? "?refresh=1" : ""}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setReport(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const sets = useMemo(
    () => ({
      high: new Set(report?.alerts.high_risk_patients),
      fever: new Set(report?.alerts.fever_patients),
      dq: new Set(report?.alerts.data_quality_issues),
    }),
    [report],
  );

  const rows = useMemo(() => {
    if (!report) return [];
    const q = query.trim().toLowerCase();
    return report.rows
      .filter((r) => filter === "all" || sets[filter].has(r.patientId))
      .filter((r) => !q || r.patientId.toLowerCase().includes(q))
      .sort((a, b) =>
        sort === "totalScore"
          ? b.totalScore - a.totalScore || a.patientId.localeCompare(b.patientId)
          : a.patientId.localeCompare(b.patientId),
      );
  }, [report, filter, query, sort, sets]);

  const cards: Array<{ key: Filter; label: string; count: number; tone: string }> = report
    ? [
        { key: "all", label: "Patients", count: report.rows.length, tone: "neutral" },
        { key: "high", label: "High risk (score ≥ 4)", count: sets.high.size, tone: "danger" },
        { key: "fever", label: "Fever (≥ 99.6°F)", count: sets.fever.size, tone: "warn" },
        { key: "dq", label: "Data quality issues", count: sets.dq.size, tone: "info" },
      ]
    : [];

  return (
    <main>
      <header>
        <div>
          <h1>DemoMed risk scoring</h1>
          {report && (
            <p className="muted">
              {report.rows.length} patients fetched (API reported {report.reportedTotal ?? "unknown"}) ·{" "}
              {new Date(report.fetchedAt).toLocaleTimeString()}
            </p>
          )}
        </div>
        <button onClick={() => load(true)} disabled={loading}>
          {loading ? "Loading…" : "Refresh from API"}
        </button>
      </header>

      {error && <div className="error">{error}</div>}
      {!report && loading && <p className="muted">Fetching patients (the API is slow and flaky, this can take a while)…</p>}

      {report && (
        <>
          <section className="cards">
            {cards.map((c) => (
              <button
                key={c.key}
                className={`card ${c.tone} ${filter === c.key ? "active" : ""}`}
                onClick={() => setFilter(c.key)}
              >
                <span className="count">{c.count}</span>
                <span>{c.label}</span>
              </button>
            ))}
          </section>

          <div className="toolbar">
            <input placeholder="Search patient ID…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <label>
              Sort by{" "}
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="totalScore">Total score</option>
                <option value="patientId">Patient ID</option>
              </select>
            </label>
          </div>

          <table>
            <thead>
              <tr>
                <th>Patient</th>
                <th>Age</th>
                <th>Blood pressure</th>
                <th>Temp</th>
                <th className="num">BP</th>
                <th className="num">Temp</th>
                <th className="num">Age</th>
                <th className="num">Total</th>
                <th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.patientId} className={sets.high.has(r.patientId) ? "row-high" : ""}>
                  <td className="mono">{r.patientId}</td>
                  <td className={r.invalidFields.includes("age") ? "bad" : ""}>{show(r.age)}</td>
                  <td className={r.invalidFields.includes("blood_pressure") ? "bad" : ""}>{show(r.bloodPressure)}</td>
                  <td className={r.invalidFields.includes("temperature") ? "bad" : ""}>{show(r.rawTemperature)}</td>
                  <td className="num">{r.bpScore}</td>
                  <td className="num">{r.tempScore}</td>
                  <td className="num">{r.ageScore}</td>
                  <td className="num">
                    <strong>{r.totalScore}</strong>
                  </td>
                  <td>
                    {sets.high.has(r.patientId) && <span className="tag danger">high risk</span>}
                    {sets.fever.has(r.patientId) && <span className="tag warn">fever</span>}
                    {sets.dq.has(r.patientId) && <span className="tag info">invalid: {r.invalidFields.join(", ")}</span>}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="muted center">
                    No patients match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
