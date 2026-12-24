// The travel feature: compares the vaccine record with a list worth asking about,
// and drafts questions for the clinic. It reports what the record says. It does not
// decide which vaccines someone needs.
import { CVX_GROUPS } from "./vaccine-codes.js";

export const VACCINE_TOPICS = [
  { name: "Tetanus and diphtheria", kind: "Routine", groups: ["DTAP", "Td", "TDAP"] },
  { name: "Measles, mumps, rubella", kind: "Routine", groups: ["MMR"] },
  { name: "Polio", kind: "Routine", groups: ["POLIO"] },
  { name: "Flu", kind: "Routine", groups: ["FLU"] },
  { name: "COVID-19", kind: "Routine", groups: ["COVID-19"] },
  { name: "Hepatitis B", kind: "Routine", groups: ["HepB"] },
  { name: "Hepatitis A", kind: "Travel", groups: ["HepA"] },
  { name: "Typhoid", kind: "Travel", groups: ["TYPHOID"] },
  { name: "Yellow fever", kind: "Travel", groups: ["YELLOWFEVER"] },
  { name: "Rabies", kind: "Travel", groups: ["RABIES"] },
  { name: "Japanese encephalitis", kind: "Travel", groups: ["Japanese encephalitis"] },
  { name: "Meningococcal", kind: "Travel", groups: ["MENING"] }
];

// rows: output of immunizationRows().current, newest first.
export function checkVaccines(rows) {
  return VACCINE_TOPICS.map((topic) => {
    const wanted = new Set(topic.groups.flatMap((group) => CVX_GROUPS[group]));
    return { ...topic, latest: rows.find((row) => row.cvx.some((code) => wanted.has(code))) || null };
  });
}

// CDC: adults need a tetanus booster (Td or Tdap) every 10 years.
// https://www.cdc.gov/tetanus/hcp/vaccine-recommendations/index.html (updated Sept 10, 2026)
// A FHIR date may be only a year or a month, so compare just the part that was recorded.
// "2016" checked during 2026 is not proof that 10 years have passed, so it returns false.
export function tetanusOverTenYears(vaccines, today) {
  const date = vaccines.find((v) => v.name === "Tetanus and diphtheria")?.latest?.date?.slice(0, 10);
  if (!date) return false;
  const tenYearsAgo = `${Number(today.slice(0, 4)) - 10}${today.slice(4)}`;
  return date < tenYearsAgo.slice(0, date.length);
}

const DAY = 86400000;
const toUtc = (date) => (/^\d{4}-\d{2}-\d{2}$/.test(date || "") ? Date.parse(date + "T00:00:00Z") : NaN);

export function tripFacts(trip, today) {
  const start = toUtc(trip.start), end = toUtc(trip.end);
  return {
    daysUntil: Number.isNaN(start) ? null : Math.round((start - toUtc(today)) / DAY),
    length: end >= start ? Math.round((end - start) / DAY) + 1 : null,
    datesReversed: end < start
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Each question names the record section it reveals ("uses"), so that a section the
// patient chooses not to share cannot leak out through a question.
export function clinicQuestions({ trip, facts, today, vaccines, immunizations, medications, allergies }) {
  const place = trip.destination?.trim() || "my destination";
  const questions = [];
  const ask = (text, uses = null) => questions.push({ text, uses });
  if (facts.daysUntil !== null && facts.daysUntil >= 0 && facts.daysUntil < 28) {
    ask(`I leave in ${plural(facts.daysUntil, "day")}. What can still be done in time?`);
  }
  if (immunizations.state === "ok" || immunizations.state === "empty") {
    const missing = vaccines.filter((v) => !v.latest).map((v) => v.name);
    if (missing.length) ask(`My record has no matching entry for: ${missing.join("; ")}. Which of these matter for ${place}, and could I have had them elsewhere?`, "immunizations");
  } else {
    ask(`My vaccine record could not be loaded. Can we go through my vaccines for ${place}?`, "immunizations");
  }
  // Skipped when the list is incomplete, because a newer dose may not have been loaded.
  if (!immunizations.partial && tetanusOverTenYears(vaccines, today)) {
    const { latest } = vaccines.find((v) => v.name === "Tetanus and diphtheria");
    ask(`My last recorded tetanus vaccine was ${latest.detail}, over 10 years ago. Do I need a booster before I go?`, "immunizations");
  }
  if (medications.rows.current.length) {
    ask(`My record lists ${plural(medications.rows.current.length, "current prescription")}. ` +
      (facts.length ? `How much should I pack for ${plural(facts.length, "day")}, and` : "How much should I pack, and") +
      ` are they all allowed in ${place}?`, "medications");
  } else {
    ask("My record shows no current prescriptions here. Can we check that against what I actually take?", "medications");
  }
  ask(allergies.rows.current.length
    ? `Do my recorded allergies (${allergies.rows.current.map((a) => a.name).join("; ")}) affect any travel vaccine or medicine?`
    : "No current allergies could be shown from my record. Can we confirm my allergies before any vaccine or medicine?", "allergies");
  if (trip.activities?.trim()) ask(`I plan to: ${trip.activities.trim()}. Does that change your advice?`);
  return questions;
}

export const shareableQuestions = (questions, included) =>
  questions.filter(({ uses }) => !uses || included[uses]).map(({ text }) => text);
