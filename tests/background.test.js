import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const normal = (tabs) => ({ type: "normal", incognito: false, tabs });
const tab = (url, index = 0, attributes = {}) => ({ url, index, incognito: false, ...attributes });

let onClick;
let fixture;
const timers = new Map();
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

globalThis.browser = {
  windows: { getAll: (options) => {
    fixture.queries.push(options);
    return fixture.snapshot();
  } },
  action: {
    onClicked: { addListener: (listener) => { onClick = listener; } },
    setBadgeText: async ({ text }) => { fixture.badge = text; },
    setTitle: async ({ title }) => { fixture.title = title; },
  },
};
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: async (text) => {
    if (fixture.rejectWrite) throw Error("clipboard denied");
    fixture.clipboard = text;
    fixture.writes += 1;
  } } },
});
await import("../Extension/Resources/background.js");

function simulate(context, windows) {
  context.mock.method(globalThis, "setTimeout", (callback) => {
    const timer = Symbol();
    timers.set(timer, callback);
    return timer;
  });
  context.mock.method(globalThis, "clearTimeout", (timer) => timers.delete(timer));
  fixture = { snapshot: async () => windows, queries: [], badge: "", title: "", clipboard: "previous", writes: 0 };
  return fixture;
}

test("copies exactly five ordered plain-text lines and clears status once (T01, T13)", async (t) => {
  const urls = Array.from({ length: 5 }, (_, index) => `https://example.test/${index}`);
  const state = simulate(t, [normal(urls.map((url, index) => tab(url, index)))]);
  await onClick();
  assert.equal(state.clipboard, urls.join("\n"));
  assert.equal(state.badge, "5");
  assert.equal(timers.size, 1);
  const [id, reset] = timers.entries().next().value;
  timers.delete(id);
  await reset();
  assert.equal(state.badge, "");
  assert.equal(state.title, "URL's copy · Copy all URLs");
});

test("keeps Safari window and tab order, pins, and distinct functional URLs (T02–04)", async (t) => {
  const a = "https://a.test/?q=1";
  const b = "https://a.test/?q=2";
  const state = simulate(t, [
    normal([tab(`${a}&utm_source=first`, 0, { pinned: true }), tab(b, 1, { active: false })]),
    normal([tab(a, 0), tab(`${b}#fragment`, 1), tab("https://youtu.be/ZR8QBAy24Is?si=x", 2),
      tab("https://www.youtube.com/watch?v=ZR8QBAy24Is&list=WL", 3)]),
  ]);
  await onClick();
  assert.deepEqual(state.queries, [{ populate: true, windowTypes: ["normal"] }]);
  assert.equal(state.clipboard, `${a}\n${b}\n${b}#fragment\nhttps://www.youtube.com/watch?v=ZR8QBAy24Is`);
});

test("excludes private and other windows and reports missing URL (T09, T10)", async (t) => {
  const state = simulate(t, [
    { ...normal([tab("https://private.test/")]), incognito: true },
    { ...normal([tab("https://unknown-type.test/")]), type: "popup" },
    normal([tab(undefined), tab("https://private.test/", 1, { incognito: true }), tab("https://public.test/", 2)]),
  ]);
  await onClick({ incognito: true });
  assert.equal(state.queries.length, 0);
  await onClick({ incognito: false });
  assert.equal(state.clipboard, "https://public.test/");
  assert.match(state.title, /без доступного URL: 1/);
});

test("preserves old clipboard on empty result, rejected copy, or unavailable API (T11)", async (t) => {
  const state = simulate(t, [normal([tab(undefined), tab("about:blank", 1)])]);
  await onClick();
  assert.equal(state.badge, "!");
  assert.match(state.title, /Нет доступных/);
  assert.equal(state.clipboard, "previous");
  state.snapshot = async () => [normal([tab("https://public.test/")])];
  state.rejectWrite = true;
  await onClick();
  assert.equal(state.badge, "!");
  assert.match(state.title, /буфер обмена/);
  assert.equal(state.clipboard, "previous");
  state.snapshot = async () => { throw Error("unavailable"); };
  await onClick();
  assert.match(state.title, /получить вкладки/);
  assert.equal(state.writes, 0);
});

test("ignores concurrent clicks and takes a fresh snapshot after completion (T12)", async (t) => {
  const state = simulate(t, []);
  let finishSnapshot;
  state.snapshot = () => new Promise((resolve) => { finishSnapshot = resolve; });
  const inFlight = onClick();
  await onClick();
  assert.equal(state.queries.length, 1);
  finishSnapshot([normal([tab("https://first.test/")])]);
  await inFlight;
  state.snapshot = async () => [normal([tab("https://next.test/")])];
  await onClick();
  assert.equal(state.writes, 2);
  assert.equal(state.clipboard, "https://next.test/");
  assert.equal(timers.size, 1);
});

test("limits access to HTTP(S) tabs and clipboard writes (T16)", async () => {
  const manifest = JSON.parse(await readFile(new URL("../Extension/Resources/manifest.json", import.meta.url)));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["tabs", "clipboardWrite"]);
  assert.deepEqual(manifest.host_permissions, ["http://*/*", "https://*/*"]);
  for (const key of ["optional_host_permissions", "content_scripts", "options_ui", "externally_connectable"]) {
    assert.equal(manifest[key], undefined);
  }
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.background.persistent, false);
  assert.equal(globalThis.setTimeout, realSetTimeout);
  assert.equal(globalThis.clearTimeout, realClearTimeout);
});
