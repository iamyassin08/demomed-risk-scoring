import { describe, expect, it } from "vitest";
import {
  ageScore,
  assessPatient,
  bloodPressureScore,
  buildAlertLists,
  parseBloodPressure,
  parseNumber,
  temperatureScore,
} from "../src/scoring.js";

const bp = (value: string) => bloodPressureScore(parseBloodPressure(value));

describe("blood pressure", () => {
  it.each([
    // systolic boundaries, diastolic kept normal
    ["119/79", 0],
    ["120/79", 1],
    ["129/79", 1],
    ["130/79", 2],
    ["139/79", 2],
    ["140/79", 3],
    // diastolic boundaries, systolic kept normal
    ["110/80", 2],
    ["110/89", 2],
    ["110/90", 3],
  ])("%s scores %i", (reading, expected) => {
    expect(bp(reading)).toBe(expected);
  });

  it.each([
    // systolic and diastolic in different stages: the higher one wins
    ["125/85", 2], // elevated systolic + stage 1 diastolic
    ["125/95", 3], // elevated systolic + stage 2 diastolic
    ["145/70", 3], // stage 2 systolic + normal diastolic
    ["135/92", 3], // stage 1 systolic + stage 2 diastolic
    ["115/85", 2], // normal systolic + stage 1 diastolic, NOT "elevated"
  ])("mixed stages: %s scores %i", (reading, expected) => {
    expect(bp(reading)).toBe(expected);
  });

  it("allows whitespace around the numbers", () => {
    expect(parseBloodPressure(" 120 / 80 ")).toEqual({ systolic: 120, diastolic: 80 });
  });

  it.each([["150/"], ["/90"], ["INVALID"], ["N/A"], [""], ["120/80/70"], ["abc/80"], ["120-80"]])(
    "%j is invalid and scores 0",
    (reading) => {
      expect(parseBloodPressure(reading)).toBeNull();
      expect(bp(reading)).toBe(0);
    },
  );

  it.each([[null], [undefined], [12080]])("non-string %j is invalid", (value) => {
    expect(parseBloodPressure(value)).toBeNull();
  });
});

describe("temperature", () => {
  it.each([
    [98.6, 0],
    [99.5, 0],
    [99.55, 0], // in the spec's gap: below the 99.6 low-fever bound
    [99.6, 1],
    [100.9, 1],
    [100.95, 1], // in the spec's gap: below the 101.0 high-fever bound
    [101.0, 2],
    [104, 2],
  ])("%f°F scores %i", (temp, expected) => {
    expect(temperatureScore(temp)).toBe(expected);
  });

  it("scores 0 when missing", () => {
    expect(temperatureScore(null)).toBe(0);
  });
});

describe("age", () => {
  it.each([
    [0, 0],
    [39, 0],
    [40, 1],
    [65, 1],
    [66, 2],
    [65.5, 2], // fractional age just over 65 is "over 65"
    [90, 2],
  ])("age %f scores %i", (age, expected) => {
    expect(ageScore(age)).toBe(expected);
  });

  it("scores 0 when missing", () => {
    expect(ageScore(null)).toBe(0);
  });
});

describe("parseNumber", () => {
  it.each([
    [45, 45],
    ["45", 45],
    [" 98.6 ", 98.6],
  ])("accepts %j", (input, expected) => {
    expect(parseNumber(input)).toBe(expected);
  });

  it.each([
    [null],
    [undefined],
    [""],
    ["   "],
    ["fifty-three"],
    ["unknown"],
    ["TEMP_ERROR"],
    ["invalid"],
    ["45 years"],
    [NaN],
    [Infinity],
    [true],
    [{}],
  ])("rejects %j", (input) => {
    expect(parseNumber(input)).toBeNull();
  });
});

describe("assessPatient", () => {
  it("sums the three category scores", () => {
    const a = assessPatient({ patient_id: "P1", age: 67, blood_pressure: "140/90", temperature: 99.2 });
    expect([a.bpScore, a.tempScore, a.ageScore, a.totalScore]).toEqual([3, 0, 2, 5]);
    expect(a.invalidFields).toEqual([]);
  });

  it.each([
    ["missing BP", { age: 50, temperature: 98.6 }, ["blood_pressure"]],
    ["malformed BP", { age: 50, temperature: 98.6, blood_pressure: "150/" }, ["blood_pressure"]],
    ["text temperature", { age: 50, temperature: "TEMP_ERROR", blood_pressure: "120/80" }, ["temperature"]],
    ["null temperature", { age: 50, temperature: null, blood_pressure: "120/80" }, ["temperature"]],
    ["text age", { age: "fifty-three", temperature: 98.6, blood_pressure: "120/80" }, ["age"]],
    ["empty age", { age: "", temperature: 98.6, blood_pressure: "120/80" }, ["age"]],
    ["everything missing", {}, ["blood_pressure", "temperature", "age"]],
  ])("%s: invalid fields score 0 and are reported", (_label, fields, expectedInvalid) => {
    const a = assessPatient({ patient_id: "X", ...fields });
    expect(a.invalidFields).toEqual(expectedInvalid);
    if (expectedInvalid.includes("blood_pressure")) expect(a.bpScore).toBe(0);
    if (expectedInvalid.includes("temperature")) expect(a.tempScore).toBe(0);
    if (expectedInvalid.includes("age")) expect(a.ageScore).toBe(0);
  });

  it("still scores the valid fields when one is invalid", () => {
    const a = assessPatient({ patient_id: "X", age: 70, blood_pressure: "INVALID", temperature: 101.5 });
    expect(a.totalScore).toBe(4); // 0 BP + 2 temp + 2 age
  });
});

describe("buildAlertLists", () => {
  const patients = [
    { patient_id: "A", age: 70, blood_pressure: "145/95", temperature: 98.6 }, // 3+0+2 = 5
    { patient_id: "B", age: 50, blood_pressure: "130/80", temperature: 99.6 }, // 2+1+1 = 4, fever
    { patient_id: "C", age: 50, blood_pressure: "130/80", temperature: 99.5 }, // 2+0+1 = 3
    { patient_id: "D", age: null, blood_pressure: "120/70", temperature: 100 }, // 1+1+0 = 2, fever, DQ
    { patient_id: "E", age: 30, blood_pressure: "/90", temperature: "invalid" }, // 0, DQ
  ];
  const alerts = buildAlertLists(patients.map(assessPatient));

  it("flags a total of exactly 4 as high risk, but not 3", () => {
    expect(alerts.high_risk_patients).toEqual(["A", "B"]);
  });

  it("flags fever at 99.6 and above, ignoring invalid temperatures", () => {
    expect(alerts.fever_patients).toEqual(["B", "D"]);
  });

  it("lists every patient with any invalid field once", () => {
    expect(alerts.data_quality_issues).toEqual(["D", "E"]);
  });
});
