# CarryOn

**Pack your health record before you fly.** CarryOn is a patient-facing SMART on FHIR app that turns a patient's record into a summary for a travel clinic visit.

- **App:** https://vpoonyak.github.io/carryon/
- **Code:** https://github.com/vpoonyak/carryon

It uses synthetic patients only. Do not enter real health information.

## Launch it

**Launch mode:** standalone patient launch. **Sandbox:** [SMART Health IT R4](https://launch.smarthealthit.org/). There are no settings to enter.

1. Open the app link above.
2. Select **Sign in as a demo patient**. The sandbox opens with Gil Sanford already chosen.
3. Select **Login**. Any password works, and one is already filled in.
4. Select **Approve**.
5. CarryOn opens with the patient's name in a blue luggage tag. That means the launch worked.
6. Try it: enter `Peru` as the destination and pick two dates. The clinic questions update as you type.
7. Under **Share with your clinic**, select **Create QR code**, then **Open what the clinic sees**.

To see how missing data is handled, sign out and choose **a patient with gaps in their record**.

Always start from the app link. CarryOn does not support an EHR launch.

## Requirement 1: Working app and clear purpose

**Who it is for:** a patient preparing for a pre-travel clinic visit.

**Problem:** travel clinics often sit outside a patient's usual health system, so patients rewrite their history on a form from memory.

**What it does:** shows the patient's allergies, medicines, conditions and vaccines, checks the vaccine record against common travel vaccines, drafts questions for the clinic, and shares it all with a QR code.

**What differs from the starter:** CarryOn began from the ideas in the Break the Code [Smart-App starter](https://github.com/samoanGuy7/Smart-App), which signs in, lists records and creates a SMART Health Link. The code was rewritten, and these parts are new:

| Starter app | CarryOn |
| --- | --- |
| Lists records | Shows vaccine history by vaccine or by date, and adds trip details, a vaccine check and clinic questions |
| A failed request shows "None recorded" | Separates no records, failed requests and access not granted |
| Mixes current and past entries | Separates them and removes entries marked as errors |
| Reads the first 20 of each type | Reads up to 500 and says when a list is incomplete |
| Shares everything, with no expiry | Patient picks sections, expiry and passcode, and can stop sharing |

## Requirement 2: FHIR data retrieval and use

CarryOn reads FHIR R4 from the SMART Health IT sandbox. `js/fhir-data.js` makes the requests and `js/record.js` turns the responses into rows.

| Resource | Request | Used for |
| --- | --- | --- |
| Patient | `GET Patient/{id}` | Name and birth date |
| AllergyIntolerance | `GET AllergyIntolerance?patient={id}&_count=100` | Allergies and reactions |
| MedicationRequest | `GET MedicationRequest?patient={id}&_count=100` | Current and past prescriptions |
| Condition | `GET Condition?patient={id}&_count=100` | Current and past conditions |
| Immunization | `GET Immunization?patient={id}&_count=100` | Vaccine list and vaccine check |

Every resource points back to the same Patient. The `{id}` comes from the sign-in response, so the app only asks for the signed-in patient's records.

**Vaccine check:** each Immunization carries a CVX code, the CDC's code for vaccines. CarryOn matches it using [CDC's CVX-to-vaccine-group table](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=vg), so a combined hepatitis A and B vaccine counts for both. `scripts/build-vaccine-codes.mjs` generates the table.

**Vaccine tables:** the full vaccine list can be arranged by vaccine or by date. "By vaccine" puts each vaccine on one line with its dates, and a combination vaccine appears under every type it covers. A record without a recognized code keeps its own name.

**Tetanus question:** if the latest tetanus vaccine on record is more than 10 years old, CarryOn adds a question asking the clinic about a booster. The interval comes from [CDC's tetanus recommendations](https://www.cdc.gov/tetanus/hcp/vaccine-recommendations/index.html). If the record holds only a year or month that doesn't prove 10 years have passed, it doesn't ask.

## Requirement 3: SMART workflow and settings

All settings are in `js/config.js`. The app also shows them under **Connection details**.

| Setting | Value | Meaning |
| --- | --- | --- |
| Launch type | Standalone patient launch | The patient starts in the app, not inside an EHR. The app supplies the server address. |
| FHIR server (`iss`) | `https://launch.smarthealthit.org/v/r4/sim/{options}/fhir` | `{options}` is the sandbox's encoded launch settings, including which patient to offer. |
| Client ID | `carryon_travel_health` | A public name for this app. It is not a secret, and it is not the access token. |
| Redirect URI | `index.html` beside `launch.html` | Where the server sends the browser back. A production server only accepts registered addresses. |
| Library | `fhirclient` 3.0.2 | Runs the protocol steps below. |

| Scope | Why it is needed |
| --- | --- |
| `launch/patient` | Asks the server to say which patient signed in |
| `openid fhirUser` | Identifies the signed-in user |
| `patient/Patient.read` | Name and birth date |
| `patient/AllergyIntolerance.read`, `patient/Condition.read`, `patient/MedicationRequest.read`, `patient/Immunization.read` | One read-only scope for each section on the page |

A server may grant fewer scopes than requested. CarryOn checks the granted list and skips anything not allowed.

```mermaid
sequenceDiagram
  participant B as CarryOn (browser)
  participant A as Authorization server
  participant F as FHIR server
  B->>F: GET {iss}/.well-known/smart-configuration
  F-->>B: Authorization and token addresses
  B->>A: authorize(): client ID, scopes, redirect URI, state, PKCE challenge
  A-->>B: Redirect to index.html with ?code and state
  B->>A: ready(): code and PKCE verifier
  A-->>B: Access token, granted scopes, patient ID
  B->>F: GET Immunization?patient={id} with the access token
  F-->>B: Bundle of records
```

1. **Starting** (`js/launch.js`): `FHIR.oauth2.authorize()` finds the server's addresses, saves a random `state` and a PKCE secret, and redirects the browser.
2. **Completing** (`js/app.js`): `FHIR.oauth2.ready()` checks `state`, exchanges the one-time code for an access token, and returns a client.
3. **Using it** (`js/fhir-data.js`): `client.request()` adds the token to each FHIR request.

PKCE proves that the app finishing sign-in is the one that started it. That matters because a browser app cannot keep a client secret.

## Requirement 4: Accurate and understandable information

| Situation | What the patient sees |
| --- | --- |
| No allergy records | "No allergy records were found. This does not mean you have no allergies." |
| Request failed | "These records could not be loaded, so this section is unknown." |
| Scope not granted | "Access to these records was not granted, so this section is unknown." |
| A field is missing | "Reaction not recorded", "Directions not recorded" |
| Vaccine has no standard code | A note that it could not be matched. The app does not guess. |
| More records than the app loads | "This list is incomplete." |

The shared summary carries the same distinctions, plus "The patient chose not to share this section."

## Requirement 5: Responsible development

**Synthetic data:** all patients come from the SMART Health IT sandbox. A banner on every app page asks people not to enter real information.

**Secrets:** the app has no client secret, password or API key. The access token stays in the browser tab's session storage, is never displayed or logged, and is cleared at sign-out. FHIR access is read-only.

**Limitations:**
- It shows one server's record. Care received elsewhere may be missing.
- MedicationRequest shows what was prescribed, not what the patient takes.
- It does not recommend vaccines or vary by destination. Apart from the tetanus question, it does not check doses or schedules.
- The shared document follows the International Patient Summary layout but has not been validated against its profiles.
- Shared links are stored on a public demo server, so this version is not suitable for real records.

## Requirement 6: Kill the Clipboard

The QR code replaces the clinic's paper history form.

- **What it shares:** the sections the patient ticks, plus their trip, questions and corrections. Patient-entered text is labelled as not verified.
- **How it works:** the browser builds a FHIR document, encrypts it with AES-256-GCM, and uploads only the encrypted file to a [public demo host](https://github.com/jmandel/vaxx.link). The key is inside the [SMART Health Link](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html) and is not sent to the host.
- **What the recipient sees:** scanning opens a [public viewer](https://viewer.tcpdev.org/) with the readable summary. They can also save the FHIR data.
- **How it reduces re-entry:** the clinic receives coded records instead of handwriting.
- **Working now:** section choice, expiry, optional passcode and stop sharing.
- **Planned:** a private host, and import into a clinic's own system.

## Run it locally

Needs Python 3 to serve the files and Node 22 or later for the tests. There is nothing to install.

```sh
npm start   # http://localhost:8080
npm test
```

## Credits

[fhirclient](https://github.com/smart-on-fhir/client-js) (Apache 2.0), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), CDC vaccine code tables, and the Break the Code starter app. Built with help from Claude, an AI coding tool.
