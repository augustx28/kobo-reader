/* Kobo Highlights service worker: keeps the app working offline and shows the reminders.
   The page always loads fresh when online; GitHub API calls are never cached. */
const SHELL = "khl-shell-v4";
const FONTS = "khl-fonts-v1";
const BOX = "khl-box"; // notes shared with the page: the library, reminder settings, what was shown when
const SHELL_FILES = ["./", "./index.html", "./manifest.webmanifest", "./icon-v2-192.png", "./icon-v2-512.png", "./icon-v2-maskable-512.png", "./badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((cache) => Promise.all(SHELL_FILES.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => ![SHELL, FONTS, BOX].includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function pageNetworkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put("./index.html", response.clone());
    return response;
  } catch (err) {
    return (await cache.match("./index.html")) || (await cache.match("./")) || Response.error();
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.hostname === "api.github.com") return;
  if (request.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith(pageNetworkFirst(request));
    return;
  }
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(request, SHELL));
    return;
  }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(staleWhileRevalidate(request, FONTS));
  }
});

/* ---------- reminders ----------
   The timer only rings this phone. The phone picks the highlights and shows them itself. */
async function boxGet(key) {
  try {
    const hit = await (await caches.open(BOX)).match("box/" + key);
    return hit ? await hit.json() : null;
  } catch (err) { return null; }
}
async function boxSet(key, value) {
  try { await (await caches.open(BOX)).put("box/" + key, new Response(JSON.stringify(value))); } catch (err) {}
}

// The newest library from GitHub, so fresh highlights show up without opening the app. Offline: the saved copy.
async function library() {
  const cfg = await boxGet("cfg");
  if (cfg && cfg.token) {
    try {
      const response = await fetch("https://api.github.com/repos/" + cfg.repo + "/contents/" + cfg.file.split("/").map(encodeURIComponent).join("/"), {
        headers: { Authorization: "Bearer " + cfg.token, Accept: "application/vnd.github.raw+json" },
        cache: "no-store",
        signal: AbortSignal.timeout(6000)
      });
      if (response.ok) {
        const lib = await response.json();
        await boxSet("lib", lib);
        return lib;
      }
    } catch (err) {}
  }
  return boxGet("lib");
}

// "How to Win: Lessons from..." becomes "How to Win", so the pop-up's title fits on one line.
function shortTitle(title) {
  const short = title.split(/\s*[:(\[]\s*|\s+[-\u2013\u2014]\s+/)[0].trim() || title;
  return short.length > 40 ? short.split(/,\s/)[0] : short;
}

// Same ids as the page uses, so a tap opens the right highlight.
function cardsFrom(lib) {
  const cards = [], texts = new Set();
  for (const [mapKey, book] of Object.entries((lib && lib.books) || {})) {
    for (const [rid, h] of Object.entries(book.highlights || {})) {
      const text = String(h.text || "").trim();
      const plain = text.toLowerCase().replace(/\s+/g, " ");
      const deleted = h.onDevice === false && (h.source || "kobo") === "kobo";
      if (!text || deleted || texts.has(plain)) continue;
      texts.add(plain);
      cards.push({
        k: (book.key || mapKey || book.title) + "::" + String(h.id || rid),
        text,
        book: shortTitle(String(book.title || "Highlight")),
        made: Date.parse(h.created) || 0
      });
    }
  }
  return cards;
}

// This week's new ones first (newest at the front), then the ones not shown for the longest.
// Mixes books when it can.
async function pick(count) {
  const seen = (await boxGet("seen")) || {};
  const week = Date.now() - 7 * 864e5;
  const line = cardsFrom(await library())
    .map((card) => ({ card, rank: seen[card.k] || (card.made > week ? -card.made : 0), mix: Math.random() }))
    .sort((a, z) => a.rank - z.rank || a.mix - z.mix);
  const out = [];
  while (out.length < count && line.length) {
    const unseen = line[0].rank <= 0;
    let i = line.findIndex((x, j) => j < 12 && (x.rank <= 0) === unseen && !out.some((c) => c.book === x.card.book));
    out.push(line.splice(Math.max(0, i), 1)[0].card);
  }
  out.forEach((card) => { seen[card.k] = Date.now(); });
  await boxSet("seen", seen);
  return out;
}

function show(card, tag, quiet) {
  return self.registration.showNotification(card.book, {
    body: card.text,
    tag,
    renotify: !quiet,
    silent: quiet,
    icon: "icon-v2-192.png",
    badge: "badge-96.png",
    data: { k: card.k },
    actions: [{ action: "next", title: "Show another" }]
  });
}

async function remind() {
  const cfg = await boxGet("cfg");
  const cards = await pick((cfg && cfg.count) || 3);
  const old = await self.registration.getNotifications();
  if (!cards.length) {
    return self.registration.showNotification("Highlights", { body: "Time to look over your highlights.", tag: "hl-0", icon: "icon-v2-192.png", badge: "badge-96.png", data: {} });
  }
  await boxSet("last", { at: Date.now(), keys: cards.map((card) => card.k) });
  // A new set takes the place of the old one. Extra old ones go away.
  old.filter((note) => +note.tag.slice(3) >= cards.length).forEach((note) => note.close());
  // Quiet ones first, so there is one sound and the first highlight ends up on top.
  for (let i = cards.length - 1; i >= 0; i--) await show(cards[i], "hl-" + i, i > 0);
}

self.addEventListener("push", (event) => event.waitUntil(remind()));

self.addEventListener("notificationclick", (event) => {
  const note = event.notification;
  event.waitUntil((async () => {
    if (event.action === "next") {
      const [card] = await pick(1);
      if (card) await show(card, note.tag, true);
      return;
    }
    note.close();
    const key = (note.data && note.data.k) || "";
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const app = open.find((client) => client.url.startsWith(self.registration.scope));
    if (app) {
      app.postMessage({ review: key });
      await app.focus();
    } else {
      await self.clients.openWindow("./#r=" + encodeURIComponent(key));
    }
  })());
});
