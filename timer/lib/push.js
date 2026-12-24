// Rings a phone with an empty web push. The phone picks and shows the highlights itself.
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { getStore } from "@netlify/blobs";

export const store = () => getStore({ name: "reminders", consistency: "strong" });

// The key pair that proves a ring comes from this timer. Made once, on first use.
export async function keys() {
  const box = store();
  const saved = await box.get("keys", { type: "json" });
  if (saved) return saved;
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  await box.setJSON("keys", { pub, jwk }, { onlyIfNew: true });
  return box.get("keys", { type: "json" });
}

export async function ring(endpoint) {
  const { pub, jwk } = await keys();
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://augustx28.github.io/kobo-reader/" };
  const text = part({ typ: "JWT", alg: "ES256" }) + "." + part(claims);
  const sig = sign("sha256", Buffer.from(text), { key: createPrivateKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }).toString("base64url");
  const res = await fetch(endpoint, {
    method: "POST",
    // Kept for 3 hours if the phone is off. A newer ring replaces an undelivered one.
    headers: { Authorization: `vapid t=${text}.${sig}, k=${pub}`, TTL: "10800", Urgency: "high", Topic: "highlights" },
  });
  return res.status;
}
