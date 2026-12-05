// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The app's optional link with ozimut.com (docs/design.md, « The app and Ozimut »): plain Node, no Electron, so that it is
// tested alone (test/t_ozimut.mjs).
// - `parseLaunch`: a `chronoz://open?ev=…&base=…&token=…&seed=…` link, which ozimut.com's « Lancer Chronoz » opens: the event
//   to open, its description and the key of its copy on Ozimut. Any page may make such a link, so only the known Ozimut
//   addresses are taken as the copy's address — never one that would send an event's operations elsewhere.
// - `makeOzimut`: the account link (a code the account approves in the browser, then a device key kept in the settings), the
//   events the account may time, and an event's key. Nothing is asked of Ozimut unless the user asks.

export const SCHEME = "chronoz";
export const OZIMUT = "https://ozimut.com";
const KNOWN = ["https://ozimut.com", "https://www.ozimut.com", "https://ocn.kerkia.com"];
const EV = /^[A-Za-z0-9_-]{1,64}$/, TOKEN = /^[A-Za-z0-9_-]{8,80}$/;

/** The Ozimut addresses taken: the known ones and the one the settings name (a test server). */
export const okBase = (base, extra = "") => {
  try { const o = new URL(base).origin; return KNOWN.includes(o) || (!!extra && o === new URL(extra).origin); } catch (e) { return false; }
};

/** `{ ev, seed, cloud }` from a launch link, or null. `extra`: an Ozimut address of the settings. */
export function parseLaunch(url, extra = "") {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  if (u.protocol !== `${SCHEME}:`) return null;
  const q = u.searchParams, ev = q.get("ev") || "";
  if (!EV.test(ev)) return null;
  let seed = null;
  try {
    const s = JSON.parse(Buffer.from(q.get("seed") || "", "base64url").toString("utf8"));
    if (s && typeof s === "object") {
      seed = {};
      for (const k of ["name", "date", "country", "type", "form", "club", "place"]) if (s[k] != null) seed[k] = String(s[k]).slice(0, 200);
      seed.race = s.race ? String(s.race).slice(0, 60) : null;
      if (seed.date && !/^\d{4}-\d{2}-\d{2}$/.test(seed.date)) delete seed.date;
    }
  } catch (e) { seed = null; }
  const base = q.get("base") || "", token = q.get("token") || "";
  const cloud = okBase(base, extra) && TOKEN.test(token) ? { url: new URL(base).origin, token } : null;
  return { ev, seed, cloud };
}

/** The first launch link among a process's arguments (Windows and Linux hand it to the app as one). */
export const launchIn = (argv) => argv.find((a) => typeof a === "string" && a.toLowerCase().startsWith(`${SCHEME}:`)) || null;

/**
 * `get()` / `set(patch)`: the settings (`ozimut`: a test server's address; `ozKey`, `ozName`: the device key and the account's
 * name); `open(url)`: the computer's browser; `fetch`. Every call resolves to an object, `{ error }` when it failed:
 * "offline" (no answer), "login" (the key refused: forgotten), "admin" (the account may not time yet), "gone" (the code ran out).
 */
export function makeOzimut({ get, set, open, fetch: f = globalThis.fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const base = () => { const b = get().ozimut; return b && okBase(b, b) ? new URL(b).origin : OZIMUT; };
  let linking = null;
  const ask = async (path, o = {}) => {
    const key = get().ozKey;
    try {
      const r = await f(`${base()}${path}`, { ...o, headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(o.headers || {}) }, signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401 && key) { set({ ozKey: null, ozName: null }); return { error: "login" }; }
      if (r.status === 403 && j.error === "admin") return { error: "admin" };
      return r.ok ? j : { error: "offline" };
    } catch (e) { return { error: "offline" }; }
  };
  return {
    status: () => ({ linked: !!get().ozKey, name: get().ozName || "", base: base() }),
    /** A code to approve: the browser opens on Ozimut's page. */
    async link() {
      const j = await f(`${base()}/api/chrono/link`, { method: "POST", signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (!j?.code) return { error: "offline" };
      linking = { code: j.code, poll: j.poll, until: Date.parse(j.expires) || Date.now() + 600e3 };
      open(j.url);
      return { code: j.code };
    },
    /** Waits for the account's answer: `{ state: "ok", name }`, or `{ error }` ("gone": given up or ran out). */
    async wait() {
      const l = linking;
      while (l && linking === l && Date.now() < l.until) {
        const j = await f(`${base()}/api/chrono/link/${l.code}?p=${encodeURIComponent(l.poll)}`, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (j?.state === "ok" && j.key) { linking = null; set({ ozKey: j.key, ozName: j.name || "" }); return { state: "ok", name: j.name || "" }; }
        if (j?.state === "gone") break;
        await wait(3000);
      }
      if (linking === l) linking = null;
      return { error: "gone" };
    },
    cancel() { linking = null; return { ok: true }; },
    async events() {
      if (!get().ozKey) return { error: "login" };
      const j = await ask("/api/chrono/events");
      if (j.name && j.name !== get().ozName) set({ ozName: j.name });
      return j.error ? j : { name: j.name || "", events: Array.isArray(j.events) ? j.events : [] };
    },
    /** The key of an event's copy on Ozimut: `{ cloud: { url, token } }`. */
    async open(ev) {
      if (!EV.test(String(ev || ""))) return { error: "offline" };
      const j = await ask(`/api/chrono/${encodeURIComponent(ev)}/token`, { method: "POST", body: "{}" });
      return j.token ? { cloud: { url: base(), token: j.token } } : { error: j.error || "offline" };
    },
    async unlink() {
      if (get().ozKey) await ask("/api/chrono/key", { method: "DELETE" });
      set({ ozKey: null, ozName: null });
      return { ok: true };
    },
  };
}
