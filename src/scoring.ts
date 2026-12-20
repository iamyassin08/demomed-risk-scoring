/**
 * Risk scoring rules for DemoMed patients.
 *
 * Every parser returns `null` for invalid or missing input. A `null` reading
 * scores 0 points and marks the patient as a data quality issue.
 */

export interface RawPatient {
  patient_id?: unknown;
  age?: unknown;
  blood_pressure?: unknown;
  temperature?: unknown;
  [key: string]: unknown;
}

export interface BloodPressure {
  systolic: number;
  diastolic: number;
}

export interface PatientAssessment {
  patientId: string;
  bpScore: number;
  tempScore: number;
  ageScore: number;
  totalScore: number;
  temperature: number | null;
  invalidFields: Array<"blood_pressure" | "temperature" | "age">;
}

export interface AlertLists {
  high_risk_patients: string[];
  fever_patients: string[];
  data_quality_issues: string[];
}

export const HIGH_RISK_THRESHOLD = 4;
export const FEVER_THRESHOLD_F = 99.6;

const NUMERIC_STRING = /^\s*-?\d+(\.\d+)?\s*$/;

/**
 * Accepts finite numbers and strings that are plainly numeric ("45", " 98.6 ").
 * Rejects null, undefined, "", booleans, NaN/Infinity, and anything with
 * extra text ("fifty-three", "45 years", "TEMP_ERROR").
 */
export function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && NUMERIC_STRING.test(value)) return Number(value);
  return null;
}

/** Parses "120/80". Returns null for "150/", "/90", "INVALID", "N/A", null, etc. */
export function parseBloodPressure(value: unknown): BloodPressure | null {
  if (typeof value !== "string") return null;
  const parts = value.split("/");
  if (parts.length !== 2) return null;
  const systolic = parseNumber(parts[0]);
  const diastolic = parseNumber(parts[1]);
  if (systolic === null || diastolic === null) return null;
  return { systolic, diastolic };
}

function systolicStage(s: number): number {
  if (s >= 140) return 3; // Stage 2
  if (s >= 130) return 2; // Stage 1
  if (s >= 120) return 1; // Elevated
  return 0; // Normal
}

function diastolicStage(d: number): number {
  // Diastolic has no "Elevated" band: <80 is normal, then straight to Stage 1.
  if (d >= 90) return 3;
  if (d >= 80) return 2;
  return 0;
}

/** Scores each reading on its own and uses the higher stage. */
export function bloodPressureScore(bp: BloodPressure | null): number {
  if (bp === null) return 0;
  return Math.max(systolicStage(bp.systolic), diastolicStage(bp.diastolic));
}

/**
 * Bands: ≤99.5 → 0, 99.6–100.9 → 1, ≥101.0 → 2.
 * The spec leaves gaps between bands (e.g. 99.55, 100.95). Each band starts at
 * its stated lower bound, so 99.55 → 0 and 100.95 → 1. This keeps the
 * fever list (temp ≥ 99.6) and the "temp score > 0" set identical.
 */
export function temperatureScore(temp: number | null): number {
  if (temp === null) return 0;
  if (temp >= 101.0) return 2;
  if (temp >= FEVER_THRESHOLD_F) return 1;
  return 0;
}

/** Bands: <40 → 0, 40–65 inclusive → 1, >65 → 2. */
export function ageScore(age: number | null): number {
  if (age === null) return 0;
  if (age > 65) return 2;
  if (age >= 40) return 1;
  return 0;
}

export function assessPatient(raw: RawPatient): PatientAssessment {
  const bp = parseBloodPressure(raw.blood_pressure);
  const temperature = parseNumber(raw.temperature);
  const age = parseNumber(raw.age);

  const invalidFields: PatientAssessment["invalidFields"] = [];
  if (bp === null) invalidFields.push("blood_pressure");
  if (temperature === null) invalidFields.push("temperature");
  if (age === null) invalidFields.push("age");

  const bpScore = bloodPressureScore(bp);
  const tempScore = temperatureScore(temperature);
  const agePoints = ageScore(age);

  return {
    patientId: String(raw.patient_id),
    bpScore,
    tempScore,
    ageScore: agePoints,
    totalScore: bpScore + tempScore + agePoints,
    temperature,
    invalidFields,
  };
}

export function buildAlertLists(assessments: PatientAssessment[]): AlertLists {
  const sortIds = (ids: string[]) => [...new Set(ids)].sort();
  return {
    high_risk_patients: sortIds(
      assessments.filter((a) => a.totalScore >= HIGH_RISK_THRESHOLD).map((a) => a.patientId),
    ),
    fever_patients: sortIds(
      assessments
        .filter((a) => a.temperature !== null && a.temperature >= FEVER_THRESHOLD_F)
        .map((a) => a.patientId),
    ),
    data_quality_issues: sortIds(
      assessments.filter((a) => a.invalidFields.length > 0).map((a) => a.patientId),
    ),
  };
}
