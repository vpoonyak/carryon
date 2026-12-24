// SMART Health Links: encrypt the summary in the browser, upload only the encrypted
// file, and put the key in the link itself. The host never receives the key.
// Spec: https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html
import { SHL_API, SHL_VIEWER } from "./config.js";

const utf8 = (text) => new TextEncoder().encode(text);
export function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

// Compact JWE with alg "dir" and enc "A256GCM":
//   header . (empty key slot) . iv . ciphertext . tag
export async function encrypt(text, keyBytes) {
  const header = base64url(utf8(JSON.stringify({ alg: "dir", enc: "A256GCM", cty: "application/fhir+json" })));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8(header), tagLength: 128 }, key, utf8(text)));
  return [header, "", base64url(iv), base64url(sealed.slice(0, -16)), base64url(sealed.slice(-16))].join(".");
}

export function linkPayload({ id, key, exp, passcode }) {
  return {
    url: `${SHL_API}/${id}`, key, exp,
    flag: passcode ? "P" : "",
    label: "Travel health summary",
    v: 1
  };
}

async function call(path, options, problem) {
  const response = await fetch(SHL_API + path, options);
  if (!response.ok) throw new Error(`${problem} (error ${response.status}).`);
  return response;
}

export async function createLink(summary, { hours, passcode }) {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const file = await encrypt(JSON.stringify(summary), keyBytes);
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  const created = await (await call("", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ exp, ...(passcode && { passcode }) })
  }, "The link could not be created")).json();
  await call(`/${encodeURIComponent(created.id)}/file`, {
    method: "POST",
    headers: { "content-type": "application/fhir+json", authorization: `Bearer ${created.managementToken}` },
    body: file
  }, "The encrypted summary could not be uploaded");
  const payload = linkPayload({ id: created.id, key: base64url(keyBytes), exp, passcode });
  return {
    id: created.id, managementToken: created.managementToken, exp,
    url: SHL_VIEWER + "shlink:/" + base64url(utf8(JSON.stringify(payload)))
  };
}

export async function stopLink(link) {
  await call(`/${encodeURIComponent(link.id)}`, {
    method: "DELETE", headers: { authorization: `Bearer ${link.managementToken}` }
  }, "The link could not be turned off");
}
