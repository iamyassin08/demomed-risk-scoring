/**
 * Usage:
 *   npm start           fetch all patients, score them, print and save the alert lists (no submission)
 *   npm run submit      same, then POST the alert lists (uses 1 of 3 attempts)
 *
 * Reads DEMOMED_API_KEY from the environment or from a local .env file.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { DemoMedClient } from "./client.js";
import { assessPatient, buildAlertLists } from "./scoring.js";

async function main() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const apiKey = process.env.DEMOMED_API_KEY;
  if (!apiKey) {
    console.error("Missing DEMOMED_API_KEY. Copy .env.example to .env and add your key.");
    process.exit(1);
  }
  const shouldSubmit = process.argv.includes("--submit");

  const client = new DemoMedClient({
    apiKey,
    baseUrl: process.env.DEMOMED_BASE_URL || undefined,
    log: (m) => console.error(`[api] ${m}`),
  });

  const { patients, reportedTotal } = await client.fetchAllPatients();
  console.log(`Fetched ${patients.length} unique patients (API reported ${reportedTotal ?? "unknown"}).\n`);

  const assessments = patients.map(assessPatient);

  console.table(
    assessments.map((a, i) => ({
      id: a.patientId,
      age: patients[i].age,
      bp: patients[i].blood_pressure,
      temp: patients[i].temperature,
      "bp pts": a.bpScore,
      "temp pts": a.tempScore,
      "age pts": a.ageScore,
      total: a.totalScore,
      invalid: a.invalidFields.join(", "),
    })),
  );

  const alerts = buildAlertLists(assessments);
  console.log("\nAlert lists:");
  console.log(JSON.stringify(alerts, null, 2));

  mkdirSync("output", { recursive: true });
  writeFileSync("output/patients.json", JSON.stringify(patients, null, 2));
  writeFileSync("output/alerts.json", JSON.stringify(alerts, null, 2));
  console.log("\nSaved output/patients.json and output/alerts.json.");

  if (!shouldSubmit) {
    console.log("Not submitted. Review the table above, then run `npm run submit` to submit.");
    return;
  }

  // Not retried on purpose: a retried POST could use up a second attempt.
  const result = await client.submit(alerts);
  writeFileSync("output/submission-result.json", JSON.stringify(result, null, 2));
  console.log("\nSubmission result:");
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
