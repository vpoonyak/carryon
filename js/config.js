// Every SMART setting lives here. None of these values is a secret.

export const APP_NAME = "CarryOn";

// SMART Health IT R4 sandbox. Its launch options travel inside the iss URL.
// Slot 0: launch type (3 = patient standalone). Slot 1: patient offered at sign-in.
export function sandboxIss(patientId = "") {
  const options = [3, patientId, "", "AUTO", 0, 0, 0, "", "", "", "", "", "", "", 0, 1, ""];
  const encoded = btoa(JSON.stringify(options)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `https://launch.smarthealthit.org/v/r4/sim/${encoded}/fhir`;
}

// Synthetic sandbox patients used by the sign-in buttons. The sandbox is shared and anyone
// can delete a patient. If one disappears, replace its id here.
export const DEMO_PATIENTS = {
  full: "768615e2-a243-499a-893c-f5d37d33353b",
  sparse: "6f8ccac9-41a3-42a2-a97b-06bfc0a91c26",
  any: ""
};

// A public client: a browser app cannot keep a client secret, so it has none.
export const CLIENT_ID = "carryon_travel_health";

// Where the authorization server sends the browser back. Resolved against the current page.
export const REDIRECT_URI = "index.html";

// Only what the page shows. Read-only, and limited to the signed-in patient.
export const SCOPES = [
  "launch/patient",                 // ask the server which patient this is
  "openid", "fhirUser",             // identify who signed in
  "patient/Patient.read",           // name and birth date
  "patient/Condition.read",         // health conditions
  "patient/AllergyIntolerance.read",// allergies
  "patient/MedicationRequest.read", // prescriptions
  "patient/Immunization.read"       // vaccine records
];

// Public demo host for encrypted SMART Health Links, and a public viewer.
export const SHL_API = "https://api.vaxx.link/api/shl";
export const SHL_VIEWER = "https://viewer.tcpdev.org/shlink.html#";
