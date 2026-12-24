import test from "node:test";
import assert from "node:assert/strict";
import { canRead, loadSection } from "../js/fhir-data.js";
import { allergyRows, conceptText, conditionRows, formatDate, immunizationRows, medicationRows, patientName } from "../js/record.js";
import { checkVaccines, clinicQuestions, shareableQuestions, tetanusOverTenYears, tripFacts } from "../js/travel.js";
import { CVX_GROUPS } from "../js/vaccine-codes.js";
import { byDate, byVaccine } from "../js/vaccine-table.js";
import { buildSummary } from "../js/ips.js";
import { base64url, encrypt, linkPayload } from "../js/shl.js";

const code = (c) => ({ coding: [{ code: c }] });
const cvx = (c, text) => ({ text, coding: [{ system: "http://hl7.org/fhir/sid/cvx", code: c }] });
const section = (state, current = []) => ({ state, partial: false, rows: { current, past: [] } });

test("scopes: v1, v2, wildcard and denied", () => {
  assert.ok(canRead("Condition", "openid patient/Condition.read"));
  assert.ok(canRead("Condition", "patient/Condition.rs"));
  assert.ok(canRead("Condition", "patient/*.*"));
  assert.ok(!canRead("Condition", "patient/Patient.read launch/patient"));
  assert.ok(!canRead("Condition", "patient/Condition.write"));
});

test("section states never confuse failure with an empty record", async () => {
  const scope = "patient/Condition.read";
  const load = (request, s = scope) => loadSection({ request }, "Condition", "p 1", s);
  let asked;
  const ok = await load(async (url) => { asked = url; return [{ entry: [{ resource: { resourceType: "Condition" } }, { resource: { resourceType: "OperationOutcome" } }], link: [{ relation: "next" }] }]; });
  assert.equal(asked, "Condition?patient=p%201&_count=100");
  assert.deepEqual([ok.state, ok.items.length, ok.partial], ["ok", 1, true]);
  assert.equal((await load(async () => ({}))).state, "empty");
  const log = console.error; console.error = () => {};
  assert.equal((await load(async () => { throw new Error("500"); })).state, "failed");
  console.error = log;
  assert.equal((await load(() => assert.fail("must not request"), "openid")).state, "denied");
});

test("dates keep their precision", () => {
  assert.equal(formatDate("2020"), "2020");
  assert.equal(formatDate("2020-03"), "Mar 2020");
  assert.equal(formatDate("2020-03-01T23:30:00-05:00"), "Mar 1, 2020");
  assert.equal(formatDate(undefined), "");
});

test("missing fields are labelled and mistakes are removed", () => {
  assert.equal(patientName({}), "Name not recorded");
  assert.equal(conceptText({ text: "Latex (substance)" }), "Latex");
  assert.equal(conceptText({ text: "Td (adult)" }), "Td (adult)");
  const allergy = allergyRows([{}, { code: { text: "x" }, verificationStatus: code("entered-in-error") }]);
  assert.equal(allergy.current.length, 1);
  assert.match(allergy.current[0].detail, /Reaction not recorded.*status not recorded/);
  assert.equal(conditionRows([{ clinicalStatus: code("resolved") }]).past.length, 1);
  const meds = medicationRows([{ status: "active" }, { status: "stopped" }, { status: "entered-in-error" }]);
  assert.deepEqual([meds.current.length, meds.past.length], [1, 1]);
  assert.match(meds.current[0].detail, /Directions not recorded/);
  assert.equal(immunizationRows([{ status: "not-done", vaccineCode: cvx("52") }]).current.length, 0);
});

test("vaccine check uses CDC codes, combination vaccines and the newest dose", () => {
  const { current } = immunizationRows([
    { status: "completed", vaccineCode: cvx("104", "HepA-HepB"), occurrenceDateTime: "2015-01-01" },
    { status: "completed", vaccineCode: cvx("52", "HepA adult"), occurrenceDateTime: "2019-01-01" },
    { status: "completed", vaccineCode: cvx("3", "MMR"), occurrenceDateTime: "2001-01-01" },
    { status: "completed", vaccineCode: { text: "Yellow fever" }, occurrenceDateTime: "2020-01-01" }
  ]);
  const latest = Object.fromEntries(checkVaccines(current).map((v) => [v.name, v.latest?.name]));
  assert.equal(latest["Hepatitis A"], "HepA adult");
  assert.equal(latest["Hepatitis B"], "HepA-HepB");
  assert.equal(latest["Measles, mumps, rubella"], "MMR");
  assert.equal(latest["Yellow fever"], undefined, "uncoded records are never guessed");
  assert.ok(CVX_GROUPS.TYPHOID.length > 0);
});

test("tetanus question appears only when the record proves 10 years have passed", () => {
  const vaccines = (date) => checkVaccines(immunizationRows([{ status: "completed", vaccineCode: cvx("115", "Tdap"), occurrenceDateTime: date }]).current);
  const over = (date) => tetanusOverTenYears(vaccines(date), "2026-12-24");
  assert.deepEqual(["2011-12-30", "2016-12-23T10:00:00Z", "2016-11", "2015"].map(over), [true, true, true, true]);
  assert.deepEqual(["2016-12-24", "2016-12", "2016", "2020-01-01", undefined].map(over), [false, false, false, false, false]);
  assert.equal(tetanusOverTenYears(checkVaccines([]), "2026-12-24"), false);
  const ask = (partial) => clinicQuestions({ trip: {}, facts: { daysUntil: 40 }, today: "2026-12-24", vaccines: vaccines("2011-12-30"),
    immunizations: { ...section("ok"), partial }, medications: section("empty"), allergies: section("empty") });
  const question = ask(false).find((q) => q.text.includes("tetanus"));
  assert.match(question.text, /over 10 years ago \(Dec 30, 2011\)/);
  assert.equal(question.uses, "immunizations", "withheld with the vaccine section");
  assert.ok(!ask(true).some((q) => q.text.includes("tetanus")));
});

test("vaccine tables group by vaccine and by date without dropping records", () => {
  const { current } = immunizationRows([
    { status: "completed", vaccineCode: cvx("104", "HepA-HepB"), occurrenceDateTime: "2019-01-01" },
    { status: "completed", vaccineCode: cvx("52", "HepA adult"), occurrenceDateTime: "2015-01-01" },
    { status: "completed", vaccineCode: cvx("115", "Tdap"), occurrenceDateTime: "2015-01-01" },
    { status: "completed", vaccineCode: { text: "Uncoded shot" } }
  ]);
  const types = byVaccine(current);
  assert.deepEqual(types.map((t) => t.name), ["Tetanus and diphtheria", "Hepatitis B", "Hepatitis A", "Uncoded shot"]);
  assert.deepEqual(types[2].dates, ["Jan 1, 2015", "Jan 1, 2019"]);
  assert.deepEqual(types[2].recordedAs, ["HepA adult", "HepA-HepB"]);
  assert.deepEqual(byDate(current).map((d) => [d.date, d.names.length]), [["Jan 1, 2015", 2], ["Jan 1, 2019", 1], ["Date not recorded", 1]]);
});

test("trip dates", () => {
  assert.deepEqual(tripFacts({ start: "2027-01-10", end: "2027-01-23" }, "2026-12-31"), { daysUntil: 10, length: 14, datesReversed: false });
  assert.equal(tripFacts({ start: "2027-01-10", end: "2027-01-01" }, "2026-12-31").datesReversed, true);
  assert.deepEqual(tripFacts({}, "2026-12-31"), { daysUntil: null, length: null, datesReversed: false });
});

test("questions do not claim gaps when vaccines failed to load", () => {
  const input = (state) => ({ trip: { destination: "Peru" }, facts: { daysUntil: 5 }, vaccines: [{ name: "Typhoid", latest: null }],
    immunizations: section(state), medications: section("empty"), allergies: section("failed") });
  assert.ok(clinicQuestions(input("failed")).every((q) => !q.text.includes("doesn't show")));
  assert.ok(clinicQuestions(input("empty")).some((q) => q.text.includes("typhoid") && q.text.includes("Peru")));
});

test("withheld sections do not leak through questions", () => {
  const questions = clinicQuestions({ trip: {}, facts: { daysUntil: 5 }, vaccines: [{ name: "Typhoid", latest: null }],
    immunizations: section("ok"), medications: section("ok", [{ name: "Loratadine" }]), allergies: section("ok", [{ name: "Latex" }]) });
  const shared = shareableQuestions(questions, { trip: true }).join(" ");
  assert.match(shared, /I leave in 5 days/);
  assert.doesNotMatch(shared, /latex|prescription|typhoid/i);
  assert.match(shareableQuestions(questions, { allergies: true }).join(" "), /latex/);
});

test("questions read naturally and split routine from travel vaccines", () => {
  const names = ["Allergy to peanuts", "Shellfish allergy", "NSAID allergy", "Allergy"].map((name) => ({ name }));
  const text = clinicQuestions({ trip: {}, facts: { daysUntil: 40 }, today: "2026-12-24", vaccines: checkVaccines([]),
    immunizations: section("empty"), medications: section("empty"), allergies: section("ok", names) }).map((q) => q.text);
  assert.match(text[0], /routine vaccines: tetanus and diphtheria, MMR \(measles, mumps, rubella\), polio, flu, COVID-19, and hepatitis B\./);
  assert.match(text[1], /travel vaccines: hepatitis A, .*rabies, Japanese encephalitis, and meningococcal\. Do I need any for my destination\?/);
  assert.match(text.at(-1), /\(peanuts, shellfish, NSAID, and allergy\)/);
});

test("summary honours sharing choices, escapes text and resolves references", () => {
  const condition = { resourceType: "Condition", id: "c1" };
  const record = { patient: { resourceType: "Patient", id: "p1" }, conditions: section("ok", [{ name: "A", detail: "d", resource: condition }]),
    allergies: section("failed"), medications: section("ok", [{ name: "SECRET", detail: "d", resource: { resourceType: "MedicationRequest", id: "m1" } }]), immunizations: section("empty") };
  const bundle = buildSummary({ record, serverUrl: "https://x/fhir/", tripLines: ["<script>"],
    included: { conditions: true, allergies: true, medications: false, immunizations: true, trip: true } });
  const sections = bundle.entry[0].resource.section;
  const reason = (title) => sections.find((s) => s.title.startsWith(title)).emptyReason.coding[0].code;
  assert.equal(reason("Medications"), "withheld");
  assert.equal(reason("Allergies"), "unavailable");
  assert.ok(!JSON.stringify(bundle).includes("SECRET"));
  assert.ok(sections.at(-1).text.div.includes("&lt;script&gt;"));
  const urls = new Set(bundle.entry.map((e) => e.fullUrl));
  for (const s of sections) for (const e of s.entry || []) assert.ok(urls.has(e.reference));
});

test("encrypted file is a valid A256GCM JWE and the payload carries the key", async () => {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const parts = (await encrypt("hello é", keyBytes)).split(".");
  assert.equal(parts.length, 5);
  assert.equal(parts[1], "");
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(parts[2], "base64url"), additionalData: Buffer.from(parts[0]) },
    key, Buffer.concat([Buffer.from(parts[3], "base64url"), Buffer.from(parts[4], "base64url")]));
  assert.equal(new TextDecoder().decode(plain), "hello é");
  assert.equal(base64url(keyBytes).length, 43);
  assert.equal(linkPayload({ id: "a", key: "k", exp: 1, passcode: "x" }).flag, "P");
});
