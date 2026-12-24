import { CLIENT_ID, DEMO_PATIENTS, REDIRECT_URI, SCOPES, sandboxIss } from "./config.js";

// Step 1 of SMART: send the browser to the authorization server.
// authorize() reads {iss}/.well-known/smart-configuration to find the sign-in and
// token addresses, saves a random "state" and a PKCE secret in sessionStorage,
// then redirects. Nothing after it runs unless that fails.
// Start clean so notes typed for one patient never appear under another.
sessionStorage.clear();

const choice = new URLSearchParams(location.search).get("demo");

FHIR.oauth2.authorize({
  iss: sandboxIss(DEMO_PATIENTS[choice] ?? DEMO_PATIENTS.full),
  clientId: CLIENT_ID,
  scope: SCOPES.join(" "),
  redirectUri: REDIRECT_URI,
  pkceMode: "required"
}).catch((error) => {
  document.querySelector("h1").textContent = "Sign-in could not start";
  document.getElementById("message").textContent =
    "The sandbox may be offline. " + (error.message || error);
});
