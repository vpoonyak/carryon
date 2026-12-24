import { CLIENT_ID, REDIRECT_URI, SCOPES } from "./config.js";
import { loadRecord } from "./fhir-data.js";
import { allergyRows, conditionRows, formatDate, immunizationRows, medicationRows, patientName } from "./record.js";
import { checkVaccines, clinicQuestions, shareableQuestions, tetanusOverTenYears, tripFacts } from "./travel.js?v=3";
import { byDate, byVaccine } from "./vaccine-table.js";
import { buildSummary } from "./ips.js";
import { createLink, stopLink } from "./shl.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const TRIP_KEY = "carryon-trip";
const today = () => new Date().toLocaleDateString("en-CA"); // local date as YYYY-MM-DD

const VIEWS = {
  allergies: { title: "Allergies", rows: allergyRows, past: "Inactive allergies",
    empty: "No allergy records were found. This does not mean you have no allergies." },
  medications: { title: "Medicines", rows: medicationRows, past: "Past prescriptions",
    empty: "No prescription records were found. You may still take medicines this record doesn't list." },
  conditions: { title: "Health conditions", rows: conditionRows, past: "Past conditions",
    empty: "No condition records were found. This does not mean you have no health conditions." },
  immunizations: { title: "All recorded vaccines", rows: immunizationRows, past: "",
    empty: "No vaccine records were found. You may have had vaccines recorded somewhere else." }
};

let client, record, link, questions = [];

// ---------- SMART: finish sign-in ----------
// ready() reads the ?code= the server sent back, checks "state", and swaps the code plus
// the PKCE secret for an access token. The client it returns adds that token to requests.
const params = new URLSearchParams(location.search);
// A saved session counts only once it holds a token. Leaving the sign-in page halfway saves
// a session without one, and that person should see the welcome page.
const hasToken = () => {
  try {
    const key = JSON.parse(sessionStorage.getItem("SMART_KEY"));
    return Boolean(JSON.parse(sessionStorage.getItem(key))?.tokenResponse?.access_token);
  } catch { return false; }
};
const signedIn = ["code", "state", "error"].some((name) => params.has(name)) || hasToken();

if (!signedIn) {
  $("welcome").hidden = false;
} else {
  $("status").hidden = false;
  $("status").textContent = "Loading your record…";
  FHIR.oauth2.ready()
    .then((readyClient) => { client = readyClient; return loadRecord(client, SCOPES.join(" ")); })
    .then(show)
    .catch((error) => {
      console.error("Sign-in or loading failed:", error.message);
      sessionStorage.clear();
      $("status").hidden = true;
      $("welcome").hidden = false;
      $("error").hidden = false;
      // 404 or 410: sign-in worked, but this patient is no longer on the server.
      if ([404, 410].includes(error.status ?? error.statusCode)) {
        $("error").replaceChildren("You signed in, but this demo patient has been removed from the shared sandbox. ",
          el("a", { href: "launch.html?demo=any", textContent: "Choose another patient" }));
      } else {
        $("error").textContent = "Your record could not be opened. Sign in again. Details: " + error.message;
      }
    });
}

// ---------- Page ----------
function show(loaded) {
  record = loaded;
  for (const key of Object.keys(VIEWS)) record[key].rows = VIEWS[key].rows(record[key].items);

  $("status").hidden = true;
  $("app").hidden = $("sign-out").hidden = false;
  $("name").textContent = patientName(record.patient);
  $("identity").textContent = "Born " + (formatDate(record.patient.birthDate) || "date not recorded");

  try {
    const saved = JSON.parse(sessionStorage.getItem(TRIP_KEY) || "{}");
    for (const field of $("trip").elements) field.value = saved[field.name] || "";
  } catch { sessionStorage.removeItem(TRIP_KEY); }

  $("records").replaceChildren(...Object.keys(VIEWS).map(recordSection));
  showVaccines();
  showConnection();
  $("include").replaceChildren(...[...Object.entries(VIEWS).map(([key, v]) => [key, v.title]), ["trip", "Trip and questions"]]
    .map(([key, title]) => el("label", {}, el("input", { type: "checkbox", name: key, checked: true }), title)));
  updateTrip();
}

// Plain-language text for a section with nothing to list.
function gapText(key) {
  const { state, rows } = record[key];
  if (state === "failed") return "These records could not be loaded, so this section is unknown. Reload the page to try again.";
  if (state === "denied") return "Access to these records was not granted, so this section is unknown.";
  if (state === "empty") return VIEWS[key].empty;
  return rows.past.length ? "No current entries. See past entries below." : "Records exist, but none could be shown as current.";
}

function rowList(rows) {
  return el("ul", { className: "list" }, ...rows.map((row) =>
    el("li", {}, el("strong", { textContent: row.name }), el("span", { textContent: row.detail }))));
}

// Each line is [row heading parts, cell parts]. Every part is its own element, so a date never splits.
function table(titles, lines, className) {
  const parts = (texts) => texts.map((textContent) => el("span", { textContent }));
  const cells = ([heading, items]) => el("tr", {}, el("th", { scope: "row" }, ...parts(heading)), el("td", { className }, ...parts(items)));
  return el("table", {}, el("thead", {}, el("tr", {}, ...titles.map((t) => el("th", { scope: "col", textContent: t })))),
    el("tbody", {}, ...lines.map(cells)));
}

// The same vaccine records in two arrangements, with a switch between them.
function vaccineTables(rows) {
  const views = {
    "By vaccine": () => table(["Vaccine", "Dates given"], byVaccine(rows).map((v) => [[v.name, ...v.recordedAs.filter((name) => name !== v.name)], v.dates]), "dates"),
    "By date": () => table(["Date given", "Vaccines"], byDate(rows).map((d) => [[d.date], d.names]), "names")
  };
  const holder = el("div");
  const buttons = Object.keys(views).map((name) => el("button", { type: "button", className: "quiet", textContent: name, onclick: () => choose(name) }));
  const choose = (name) => {
    buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.textContent === name)));
    holder.replaceChildren(views[name]());
  };
  const group = el("div", { className: "switch" }, ...buttons);
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Arrange vaccines");
  choose("By vaccine");
  return el("div", {}, group, holder);
}

const folded = (title, rows) => el("details", {}, el("summary", { textContent: `${title} (${rows.length})` }), rowList(rows));

function recordSection(key) {
  const { rows, partial } = record[key];
  const section = el("section", { className: key === "immunizations" ? "full" : "" }, el("h2", { textContent: VIEWS[key].title }));
  if (rows.current.length) section.append(key === "immunizations" ? vaccineTables(rows.current) : rowList(rows.current));
  else section.append(el("p", { className: "notice", textContent: gapText(key) }));
  if (partial) section.append(el("p", { className: "notice", textContent: "This list is incomplete. Your record has more entries than CarryOn loads." }));
  if (rows.past.length) section.append(folded(VIEWS[key].past, rows.past));
  return section;
}

function showVaccines() {
  const { state, rows } = record.immunizations;
  if (state === "failed" || state === "denied") {
    $("vaccine-check").replaceChildren(el("p", { className: "notice", textContent: gapText("immunizations") }));
    return;
  }
  const vaccines = checkVaccines(rows.current);
  const oldTetanus = !record.immunizations.partial && tetanusOverTenYears(vaccines, today());
  const age = (name) => (oldTetanus && name === "Tetanus and diphtheria" ? " (over 10 years ago)" : "");
  const body = vaccines.map(({ name, kind, latest }) => el("tr", {},
    el("th", { scope: "row", textContent: name }), el("td", { textContent: kind }),
    latest ? el("td", { textContent: `${latest.detail}: ${latest.name}${age(name)}` })
      : el("td", { className: "gap", textContent: "No match in this record" })));
  const head = el("thead", {}, el("tr", {}, ...["Vaccine", "Type", "Latest matching record"].map((t) => el("th", { scope: "col", textContent: t }))));
  $("vaccine-check").replaceChildren(el("table", {}, head, el("tbody", {}, ...body)));
  const uncoded = rows.current.filter((row) => !row.cvx.length).length;
  if (uncoded) {
    $("vaccine-check").append(el("p", { className: "notice", textContent:
      `${uncoded} vaccine record${uncoded === 1 ? " has" : "s have"} no standard code, so CarryOn could not match ${uncoded === 1 ? "it" : "them"} here. Check "All recorded vaccines" below.` }));
  }
}

function readTrip() { return Object.fromEntries(new FormData($("trip"))); }

function updateTrip() {
  const trip = readTrip();
  sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
  const facts = tripFacts(trip, today());
  const { daysUntil, length } = facts;

  $("countdown").textContent = daysUntil === null ? ""
    : daysUntil > 1 ? `${daysUntil} days to go` : daysUntil === 1 ? "Leaving tomorrow" : daysUntil === 0 ? "Leaving today" : "";
  $("trip-note").textContent = facts.datesReversed ? "Your return date is before you leave. Check the dates."
    : daysUntil !== null && daysUntil < 0 ? "Your leaving date has passed. Check the dates."
    : "CDC suggests seeing a clinician at least 4 to 6 weeks before you travel." + (length ? ` Your trip is ${length} day${length === 1 ? "" : "s"} long.` : "");

  questions = clinicQuestions({
    trip, facts, today: today(), vaccines: checkVaccines(record.immunizations.rows.current),
    immunizations: record.immunizations, medications: record.medications, allergies: record.allergies
  });
  $("questions").replaceChildren(...questions.map((q) => el("li", { textContent: q.text })));
}
$("trip").addEventListener("input", updateTrip);
$("trip").addEventListener("submit", (event) => event.preventDefault());

// Shows the SMART settings in use. The access token is never displayed.
function showConnection() {
  const state = client.getState();
  const rows = {
    "Launch type": "Standalone patient launch",
    "FHIR server (iss)": state.serverUrl,
    "Authorization address": state.authorizeUri,
    "Token address": state.tokenUri,
    "Client ID": CLIENT_ID + " (public client, no secret)",
    "Redirect URI": state.redirectUri || REDIRECT_URI,
    "Scopes requested": SCOPES.join(" "),
    "Scopes granted": record.granted,
    "Patient ID": client.patient.id,
    "Access token": state.tokenResponse?.access_token ? "Received and kept in this tab only" : "Not received"
  };
  $("connection-list").replaceChildren(...Object.entries(rows).flatMap(([k, v]) =>
    [el("dt", { textContent: k }), el("dd", { textContent: v || "Not provided" })]));
}

// ---------- Sharing ----------
$("share-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target, button = form.querySelector("button");
  const included = Object.fromEntries([...form.querySelectorAll("[type=checkbox]")].map((box) => [box.name, box.checked]));
  if (!Object.values(included).some(Boolean)) { $("share-status").textContent = "Choose at least one section to share."; return; }
  button.disabled = true;
  $("share-status").textContent = "Encrypting and uploading…";
  try {
    if (link) { await stopLink(link); clearLink(); } // one live link at a time
    const trip = readTrip();
    const tripLines = [
      trip.destination && "Destination: " + trip.destination,
      trip.start && "Leaving: " + formatDate(trip.start), trip.end && "Returning: " + formatDate(trip.end),
      trip.activities && "Plans: " + trip.activities,
      trip.notes && "Patient says the record needs correcting: " + trip.notes,
      ...shareableQuestions(questions, included).map((q) => "Question: " + q)
    ].filter(Boolean);
    const summary = buildSummary({ record, included, tripLines, serverUrl: client.getState("serverUrl") });
    link = await createLink(summary, { hours: Number(form.elements.hours.value), passcode: form.elements.passcode.value.trim() });
    const code = qrcode(0, "L");
    code.addData(link.url);
    code.make();
    $("qr").src = code.createDataURL(4, 16);
    $("share-open").href = link.url;
    $("share-expiry").textContent = "Works until " + new Date(link.exp * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) + ".";
    $("share-result").hidden = false;
    $("share-status").textContent = "Ready. Later changes on this page need a new QR code.";
  } catch (error) {
    $("share-status").textContent = error.message + " Try again in a moment.";
  } finally { button.disabled = false; }
});

function clearLink() {
  link = null;
  $("share-result").hidden = true;
  $("qr").removeAttribute("src");
  $("share-open").removeAttribute("href");
}

$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(link.url); $("share-status").textContent = "Link copied."; }
  catch { $("share-status").textContent = "The link could not be copied. Open it and copy the address instead."; }
});

$("stop").addEventListener("click", async () => {
  $("stop").disabled = true;
  try { await stopLink(link); clearLink(); $("share-status").textContent = "Sharing stopped. The link no longer opens."; }
  catch (error) { $("share-status").textContent = error.message + " The link may still work."; }
  finally { $("stop").disabled = false; }
});

$("sign-out").addEventListener("click", () => { sessionStorage.clear(); location.replace("./"); });
