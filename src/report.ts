/**
 * Fetches every patient and scores them. Used by the web dashboard (`pnpm dev`).
 */
import { existsSync } from "node:fs";
import { DemoMedClient } from "./client.js";
import { assessPatient, buildAlertLists, type AlertLists, type PatientAssessment } from "./scoring.js";

export interface ReportRow extends PatientAssessment {
  age: unknown;
  bloodPressure: unknown;
  rawTemperature: unknown;
}

export interface Report {
  fetchedAt: string;
  reportedTotal: number | null;
  rows: ReportRow[];
  alerts: AlertLists;
}

export async function buildReport(): Promise<Report> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const apiKey = process.env.DEMOMED_API_KEY;
  if (!apiKey) throw new Error("Missing DEMOMED_API_KEY. Copy .env.example to .env and add your key.");

  const client = new DemoMedClient({
    apiKey,
    baseUrl: process.env.DEMOMED_BASE_URL || undefined,
    log: (m) => console.error(`[api] ${m}`),
  });
  const { patients, reportedTotal } = await client.fetchAllPatients();
  const assessments = patients.map(assessPatient);

  return {
    fetchedAt: new Date().toISOString(),
    reportedTotal: reportedTotal ?? null,
    rows: assessments.map((a, i) => ({
      ...a,
      age: patients[i].age,
      bloodPressure: patients[i].blood_pressure,
      rawTemperature: patients[i].temperature,
    })),
    alerts: buildAlertLists(assessments),
  };
}
