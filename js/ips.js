// Builds the document that gets shared: a FHIR document Bundle laid out like an
// International Patient Summary. It has not been validated against the IPS profiles.
import { APP_NAME } from "./config.js";
import { patientName } from "./record.js";

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const narrative = (lines) => ({
  status: "generated",
  div: `<div xmlns="http://www.w3.org/1999/xhtml"><ul>${lines.map((l) => `<li>${escape(l)}</li>`).join("")}</ul></div>`
});

const PARTS = [
  { key: "medications", title: "Medications", code: "10160-0" },
  { key: "allergies", title: "Allergies and intolerances", code: "48765-2" },
  { key: "conditions", title: "Problems", code: "11450-4" },
  { key: "immunizations", title: "Immunizations", code: "11369-6" }
];
const EMPTY_TEXT = {
  ok: "No current entries. Older or inactive entries exist in the source record.",
  empty: "The server returned no records. This does not mean there are none.",
  denied: "Access to these records was not granted.",
  failed: "These records could not be loaded. The information is unknown."
};

export function buildSummary({ record, included, serverUrl, tripLines, now = new Date(), uuid = () => crypto.randomUUID() }) {
  const base = serverUrl.replace(/\/$/, "");
  const url = (resource) => `${base}/${resource.resourceType}/${resource.id}`;
  const entries = [{ fullUrl: url(record.patient), resource: record.patient }];

  const section = PARTS.map(({ key, title, code }) => {
    const common = { title, code: { coding: [{ system: "http://loinc.org", code }] } };
    const empty = (reason, text) => ({
      ...common, text: narrative([text]),
      emptyReason: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: reason }], text }
    });
    if (!included[key]) return empty("withheld", "The patient chose not to share this section.");
    const { state, rows, partial } = record[key];
    if (!rows.current.length) return empty("unavailable", EMPTY_TEXT[state]);
    rows.current.forEach((row) => entries.push({ fullUrl: url(row.resource), resource: row.resource }));
    const lines = rows.current.map((row) => `${row.name} (${row.detail})`);
    if (partial) lines.push("This list is incomplete. The source record has more entries.");
    return { ...common, text: narrative(lines), entry: rows.current.map((row) => ({ reference: url(row.resource) })) };
  });
  if (included.trip && tripLines.length) {
    section.push({ title: "Travel plans and questions (entered by the patient, not verified)", text: narrative(tripLines) });
  }

  const composition = {
    resourceType: "Composition", id: uuid(), status: "final",
    type: { coding: [{ system: "http://loinc.org", code: "60591-5", display: "Patient summary Document" }] },
    subject: { reference: url(record.patient), display: patientName(record.patient) },
    date: now.toISOString(),
    author: [{ display: `${APP_NAME} (assembled from the patient's record)` }],
    title: "Travel health summary",
    section
  };
  return {
    resourceType: "Bundle", type: "document", timestamp: now.toISOString(),
    identifier: { system: "urn:ietf:rfc:3986", value: `urn:uuid:${uuid()}` },
    entry: [{ fullUrl: `urn:uuid:${composition.id}`, resource: composition }, ...entries]
  };
}
