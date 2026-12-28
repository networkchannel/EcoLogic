import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = p => readFileSync(new URL(`../sidecars/panel/${p}`, import.meta.url), "utf8");
const app = read("ui/app.js");
const html = read("index.html");
const routes = new Set([...read("main.mjs").matchAll(/app\.api\("([^"]+)"/g)].map(m => m[1]));

test("chaque élément utilisé par le script existe une seule fois dans la page", () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  const used = [...app.matchAll(/(?:\$|setText)\('([a-z][a-z0-9-]*)'[,)]/g)].map(m => m[1]);
  assert.ok(used.length > 80);
  assert.deepEqual([...new Set(used)].filter(id => !ids.includes(id)), []);
});

test("chaque route appelée existe", () => {
  for (const src of [app, read("fresh.html"), read("cosmic.html")]) {
    const called = [...src.matchAll(/['"](\/(?:bridge|tools|addons|reload|apply|start|status)[a-z/-]*)['"]/g)].map(m => m[1]);
    assert.deepEqual([...new Set(called)].filter(r => !routes.has(r)), []);
  }
});

test("aucune ressource externe et aucune donnée injectée en HTML", () => {
  for (const f of ["index.html", "cosmic.html", "fresh.html", "ui/app.css", "ui/tokens.css"]) {
    assert.doesNotMatch(read(f), /(?:src|href)="https?:|url\(["']?https?:|@import/, f);
  }
  assert.doesNotMatch(app + read("fresh.html") + read("cosmic.html"), /\.innerHTML\s*=|insertAdjacentHTML|document\.write/);
});

test("les variables de style ont un préfixe propre à EcoLogic", () => {
  // Antigravity injecte ses propres variables (--accent…) dans la page du panneau.
  const defined = new Set([...read("ui/tokens.css").matchAll(/^\s+(--[\w-]+):/gm)].map(m => m[1]));
  for (const name of defined) assert.match(name, /^--eco-/);
  for (const f of ["index.html", "cosmic.html", "fresh.html", "ui/app.css", "ui/app.js"]) {
    for (const [, name] of read(f).matchAll(/var\((--[\w-]+)/g)) assert.ok(defined.has(name), `${f} ${name}`);
  }
});
