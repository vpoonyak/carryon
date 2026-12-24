// Turns FHIR resources into plain rows for the page. A missing field stays visibly missing.

const NOT_RECORDED = "not recorded";
const codes = (concept) => (concept?.coding || []).map((coding) => coding.code);
const has = (concept, ...wanted) => codes(concept).some((code) => wanted.includes(code));

// SNOMED names end in a category such as "(finding)". Patients don't need it, so the page hides it.
// The shared FHIR resources keep the original text.
const CATEGORY = / \((?:finding|disorder|substance|organism|situation|procedure|product|event|person|medicinal product)\)$/;

export function conceptText(concept) {
  const text = concept?.text || concept?.coding?.find((c) => c.display)?.display || concept?.coding?.[0]?.code || "";
  return text.replace(CATEGORY, "");
}

export function patientName(patient) {
  const names = patient?.name || [];
  const name = names.find((n) => n.use === "official") || names[0];
  const joined = [...(name?.given || []), name?.family].filter(Boolean).join(" ");
  return name?.text || joined || "Name " + NOT_RECORDED;
}

// FHIR dates may be a year, a year and month, or a full date. Never invent the missing part.
export function formatDate(value) {
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(value || "");
  if (!match) return "";
  const [, y, m, d] = match;
  const options = { year: "numeric", ...(m && { month: "short" }), ...(d && { day: "numeric" }), timeZone: "UTC" };
  return new Date(Date.UTC(+y, +(m || 1) - 1, +(d || 1))).toLocaleDateString("en-US", options);
}

const byDateDesc = (a, b) => (b.date || "").localeCompare(a.date || "");

// Each function returns { current, past }. Entries marked as mistakes are left out of both.
export function conditionRows(items) {
  const rows = items.filter((c) => !has(c.verificationStatus, "entered-in-error", "refuted")).map((c) => ({
    name: conceptText(c.code) || "Condition name " + NOT_RECORDED,
    date: c.onsetDateTime || c.recordedDate || "",
    detail: [
      c.onsetDateTime ? "Since " + formatDate(c.onsetDateTime) : "Start date " + NOT_RECORDED,
      !c.clinicalStatus && "status " + NOT_RECORDED,
      has(c.verificationStatus, "unconfirmed", "provisional", "differential") && "not confirmed"
    ].filter(Boolean).join(", "),
    past: has(c.clinicalStatus, "inactive", "remission", "resolved"),
    resource: c
  }));
  return split(rows);
}

export function allergyRows(items) {
  const rows = items.filter((a) => !has(a.verificationStatus, "entered-in-error", "refuted")).map((a) => {
    const reactions = (a.reaction || []).flatMap((r) => r.manifestation || []).map(conceptText).filter(Boolean);
    return {
      name: conceptText(a.code) || "Allergy name " + NOT_RECORDED,
      date: a.recordedDate || "",
      detail: [
        reactions.length ? "Reaction: " + [...new Set(reactions)].join(", ") : "Reaction " + NOT_RECORDED,
        a.criticality === "high" && "marked high risk",
        !a.clinicalStatus && "status " + NOT_RECORDED
      ].filter(Boolean).join(", "),
      past: has(a.clinicalStatus, "inactive", "resolved"),
      resource: a
    };
  });
  return split(rows);
}

export function medicationRows(items) {
  const rows = items.filter((m) => m.status !== "entered-in-error").map((m) => {
    const dosage = (m.dosageInstruction || []).map((d) => d.text?.replace(/\.$/, "")).filter(Boolean).join("; ");
    return {
      name: conceptText(m.medicationCodeableConcept) || m.medicationReference?.display || "Medicine name " + NOT_RECORDED,
      date: m.authoredOn || "",
      detail: [
        dosage || "Directions " + NOT_RECORDED,
        m.authoredOn ? "prescribed " + formatDate(m.authoredOn) : "prescription date " + NOT_RECORDED,
        m.status === "on-hold" && "on hold",
        (!m.status || m.status === "unknown") && "status " + NOT_RECORDED
      ].filter(Boolean).join(", "),
      past: ["stopped", "completed", "cancelled", "draft"].includes(m.status),
      resource: m
    };
  });
  return split(rows);
}

export function immunizationRows(items) {
  const rows = items.filter((i) => i.status === "completed").map((i) => ({
    name: conceptText(i.vaccineCode) || "Vaccine name " + NOT_RECORDED,
    date: i.occurrenceDateTime || "",
    detail: formatDate(i.occurrenceDateTime) || i.occurrenceString || "Date " + NOT_RECORDED,
    cvx: (i.vaccineCode?.coding || []).filter((c) => c.system === "http://hl7.org/fhir/sid/cvx" && c.code)
      .map((c) => c.code.padStart(2, "0")),
    past: false,
    resource: i
  }));
  return split(rows);
}

function split(rows) {
  rows.sort(byDateDesc);
  return { current: rows.filter((r) => !r.past), past: rows.filter((r) => r.past) };
}
