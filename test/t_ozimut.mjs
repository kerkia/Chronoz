// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

// node test/t_ozimut.mjs — the app's optional link with ozimut.com (app/ozimut.mjs): the chronoz:// links ozimut.com's
// « Lancer Chronoz » opens, and the account link (a code approved in the browser, the device key, the events, an event's key)
// against a made-up server.
import { parseLaunch, launchIn, makeOzimut, okBase } from "../app/ozimut.mjs";

let fails = 0, n = 0;
const eq = (a, b, what) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; console.log(`FAIL ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); } };
const seed = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOK = "abcdefghij0123456789ABCDEFGHIJ0123456789";

// ---- launch links ----
const s = seed({ name: "Régionale du Bois Joli", date: "2027-03-14", country: "FR", type: "individual", club: "9901 - CO INVENTÉ", race: "a123", evil: "<x>" });
let l = parseLaunch(`chronoz://open?ev=eabc234defg&base=https%3A%2F%2Fozimut.com&token=${TOK}&seed=${s}`);
eq(l?.ev, "eabc234defg", "the event");
eq(l?.seed?.name, "Régionale du Bois Joli", "its name, accents kept");
eq(l?.seed?.evil, undefined, "nothing but the description's fields");
eq(l?.cloud, { url: "https://ozimut.com", token: TOK }, "the copy on Ozimut");
eq(parseLaunch(`chronoz://open?ev=e1&base=https%3A%2F%2Fevil.example&token=${TOK}`)?.cloud, null, "another site's address is never the copy's");
eq(parseLaunch(`chronoz://open?ev=e1&base=http%3A%2F%2Flocalhost%3A8788&token=${TOK}`)?.cloud, null, "a test server only when the settings name it");
eq(parseLaunch(`chronoz://open?ev=e1&base=http%3A%2F%2Flocalhost%3A8788&token=${TOK}`, "http://localhost:8788")?.cloud?.url, "http://localhost:8788", "the settings' test server");
eq(parseLaunch("chronoz://open?ev=../../x"), null, "a bad event id");
eq(parseLaunch("https://ozimut.com/?ev=e1"), null, "not our scheme");
eq(parseLaunch("chronoz://open?ev=e1&seed=%%%")?.seed, null, "a broken description is dropped, the event still opens");
eq(parseLaunch("chronoz://open?ev=e1&seed=" + seed({ date: "tomorrow" }))?.seed?.date, undefined, "a bad date dropped");
eq(launchIn(["C:\Chronoz.exe", "--flag", "chronoz://open?ev=e1"]), "chronoz://open?ev=e1", "the link among the arguments");
eq(launchIn(["C:\Chronoz.exe"]), null, "no link");
eq(okBase("https://ocn.kerkia.com/x"), true, "the former address");

// ---- the account link, against a made-up server ----
let set = {}, opened = [], approved = false, polls = 0;
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const fakeFetch = async (url, o = {}) => {
  const u = new URL(url), auth = o.headers?.Authorization || "";
  if (u.pathname === "/api/chrono/link" && o.method === "POST") return reply(200, { code: "ABCD2345", poll: "secret", expires: new Date(Date.now() + 600e3).toISOString(), url: "https://ozimut.com/#/chronoz?lien=ABCD2345" });
  if (u.pathname === "/api/chrono/link/ABCD2345") { polls++; if (polls >= 2) approved = true; return reply(200, approved ? { state: "ok", key: "7.k", name: "Camille Martin" } : { state: "pending" }); }
  if (u.pathname === "/api/chrono/events") return auth === "Bearer 7.k" ? reply(200, { name: "Camille Martin", events: [{ ev: "e1", name: "Nuit", date: "2027-01-02" }] }) : reply(401, { error: "login required" });
  if (u.pathname === "/api/chrono/e1/token") return auth === "Bearer 7.k" ? reply(200, { token: TOK }) : reply(401, {});
  if (u.pathname === "/api/chrono/key" && o.method === "DELETE") return reply(200, { ok: true });
  return reply(404, {});
};
const oz = makeOzimut({ get: () => set, set: (p) => { set = { ...set, ...p }; }, open: (u) => opened.push(u), fetch: fakeFetch, wait: async () => {} });
eq(oz.status().linked, false, "not linked at first");
eq(await oz.events(), { error: "login" }, "no events before the link");
eq(await oz.link(), { code: "ABCD2345" }, "a code");
eq(opened, ["https://ozimut.com/#/chronoz?lien=ABCD2345"], "the browser opened on Ozimut's page");
eq(await oz.wait(), { state: "ok", name: "Camille Martin" }, "the account said yes");
eq(set.ozKey, "7.k", "the device key kept in the settings");
eq((await oz.events()).events.length, 1, "the account's events");
eq(await oz.open("e1"), { cloud: { url: "https://ozimut.com", token: TOK } }, "an event's key");
set.ozKey = "7.revoked";
eq(await oz.events(), { error: "login" }, "a refused key");
eq(set.ozKey, null, "is forgotten");
set.ozKey = "7.k";
eq(await oz.unlink(), { ok: true }, "signing out");
eq(oz.status().linked, false, "forgets the key");
const down = makeOzimut({ get: () => ({ ozKey: "7.k" }), set: () => {}, open: () => {}, fetch: async () => { throw new Error("offline"); } });
eq(await down.events(), { error: "offline" }, "no Internet");

console.log(`${n - fails}/${n} ozimut checks passed`);
if (fails) process.exit(1);
