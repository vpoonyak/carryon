// Reads the patient's record. Each section ends in one of four states, so the page
// never has to guess whether an empty list means "none" or "we could not look":
//   ok      records came back
//   empty   the server answered and had no records
//   denied  the patient or server did not grant this scope
//   failed  the request did not work

export const SECTIONS = {
  conditions: "Condition",
  allergies: "AllergyIntolerance",
  medications: "MedicationRequest",
  immunizations: "Immunization"
};
const MAX_PAGES = 5;

// Granted scopes can be narrower than requested ones. Accepts SMART v1 (.read) and v2 (.rs).
export function canRead(type, grantedScope) {
  return grantedScope.split(/\s+/).some((scope) => {
    const match = /^(?:patient|user)\/(\*|[A-Za-z]+)\.([a-z*]+)/.exec(scope);
    if (!match || (match[1] !== "*" && match[1] !== type)) return false;
    return match[2] === "read" || match[2] === "*" || (match[2].includes("r") && match[2].includes("s"));
  });
}

export async function loadSection(client, type, patientId, grantedScope) {
  if (!canRead(type, grantedScope)) return { state: "denied", items: [], partial: false };
  try {
    // GET {iss}/{type}?patient={id}, with the access token in the Authorization header.
    const pages = [].concat(await client.request(
      `${type}?patient=${encodeURIComponent(patientId)}&_count=100`, { pageLimit: MAX_PAGES }));
    const items = pages.flatMap((page) => page?.entry || [])
      .map((entry) => entry.resource).filter((resource) => resource?.resourceType === type);
    const partial = (pages.at(-1)?.link || []).some((link) => link.relation === "next");
    return { state: items.length ? "ok" : "empty", items, partial };
  } catch (error) {
    console.error(`${type} request failed`, error.message);
    return { state: "failed", items: [], partial: false };
  }
}

export async function loadRecord(client, requestedScope) {
  const patientId = client.patient.id;
  if (!patientId) throw new Error("The server did not say which patient signed in.");
  // A server may leave scope out of its reply when it granted exactly what was asked.
  const granted = client.getState("tokenResponse.scope") || requestedScope;
  const names = Object.keys(SECTIONS);
  const [patient, ...sections] = await Promise.all([
    client.patient.read(),
    ...names.map((name) => loadSection(client, SECTIONS[name], patientId, granted))
  ]);
  return { patient, granted, ...Object.fromEntries(names.map((name, i) => [name, sections[i]])) };
}
