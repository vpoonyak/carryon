// Two ways to read the same Immunization records: by vaccine, or by date given.
import { CVX_GROUPS } from "./vaccine-codes.js";
import { VACCINE_TOPICS } from "./travel.js?v=3";

const TYPES = [
  ...VACCINE_TOPICS,
  { name: "HPV", groups: ["HPV"] },
  { name: "Pneumococcal", groups: ["PneumoPCV", "PneumoPPV"] },
  { name: "Meningococcal B", groups: ["MeningB"] },
  { name: "Chickenpox", groups: ["VARICELLA"] },
  { name: "Shingles", groups: ["ZOSTER"] },
  { name: "RSV", groups: ["RSV"] },
  { name: "Hib", groups: ["HIB"] },
  { name: "Rotavirus", groups: ["ROTAVIRUS"] },
  { name: "Tuberculosis (BCG)", groups: ["BCG"] },
  { name: "Cholera", groups: ["cholera"] },
  { name: "Dengue", groups: ["DENGUE"] },
  { name: "Chikungunya", groups: ["Chikungunya"] },
  { name: "Tick-borne encephalitis", groups: ["Tick-borne encephalitis"] }
].map(({ name, groups }) => ({ name, codes: new Set(groups.flatMap((group) => CVX_GROUPS[group])) }));

const unique = (values) => [...new Set(values)];
// Oldest first, as on a paper vaccine card. Records without a date go last.
const oldestFirst = (rows) => [...rows].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
const line = (name, rows) => ({ name, dates: unique(rows.map((r) => r.detail)), recordedAs: unique(rows.map((r) => r.name)) });

// A combination vaccine appears under every type it covers. A record whose code is missing or
// not in the list keeps its own name, so nothing is dropped or guessed.
export function byVaccine(rows) {
  const sorted = oldestFirst(rows);
  const matches = (type) => sorted.filter((row) => row.cvx.some((code) => type.codes.has(code)));
  const known = TYPES.map((type) => line(type.name, matches(type))).filter(({ dates }) => dates.length);
  const others = sorted.filter((row) => !TYPES.some((type) => row.cvx.some((code) => type.codes.has(code))));
  return [...known, ...unique(others.map((row) => row.name)).map((name) => line(name, others.filter((row) => row.name === name)))];
}

// One line per date, with everything given that day together.
export function byDate(rows) {
  const sorted = oldestFirst(rows);
  return unique(sorted.map((row) => row.detail)).map((date) =>
    ({ date, names: sorted.filter((row) => row.detail === date).map((row) => row.name) }));
}
