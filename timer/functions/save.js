// The reader app saves its days and times here. No highlights are ever sent.
import { createHash } from "node:crypto";
import { keys, ring, store } from "../lib/push.js";
import { localTime } from "../lib/when.js";

const PAGE = "https://augustx28.github.io";
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

function clean(body) {
  const b = JSON.parse(body);
  const url = new URL(b.endpoint);
  if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname)) throw new Error("endpoint");
  if (!/^[0-9a-f]{64}$/.test(b.auth)) throw new Error("auth");
  if (!b.on) return { auth: b.auth, endpoint: url.href, on: false };
  const days = [...new Set(b.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  const times = [...new Set(b.times)].filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 6);
  if (!days.length || !times.length) throw new Error("schedule");
  localTime(Date.now(), b.tz); // throws for an unknown time zone
  return { auth: b.auth, endpoint: url.href, on: true, days, times, tz: b.tz, now: b.now === true };
}

export default async (req) => {
  const headers = { "Access-Control-Allow-Origin": PAGE, "Cache-Control": "no-store" };
  const say = (status, data) => Response.json(data, { status, headers });
  const { pub } = await keys();
  if (req.method === "GET") return say(200, { key: pub });

  let b;
  try { b = clean((await req.text()).slice(0, 4096)); } catch { return say(400, { error: "bad request" }); }

  // The first phone to connect owns the timer. After that, only the same GitHub token
  // (sent as a fingerprint, never the token) or a phone that's already saved can change it.
  const box = store();
  const id = createHash("sha256").update(b.endpoint).digest("hex").slice(0, 32);
  const owner = await box.get("owner");
  if (owner && owner !== b.auth && !(await box.get("phone/" + id))) return say(403, { error: "not yours" });
  if (owner !== b.auth) await box.set("owner", b.auth);

  if (!b.on) {
    await box.delete("phone/" + id);
    await box.delete("last/" + id);
    return say(200, { ok: true, key: pub });
  }
  const { date, time } = localTime(Date.now(), b.tz);
  await box.set("last/" + id, `${date}T${time}`); // only times after now count
  await box.setJSON("phone/" + id, { endpoint: b.endpoint, days: b.days, times: b.times, tz: b.tz });
  return say(200, { ok: true, key: pub, rang: b.now ? await ring(b.endpoint) : null });
};

export const config = { path: "/save", method: ["GET", "POST"] };
