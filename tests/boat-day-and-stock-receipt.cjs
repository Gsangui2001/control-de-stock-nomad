const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const read = path => fs.readFileSync(path, "utf8");
function at(iso) {
  return class extends Date {
    constructor(...args) { super(...(args.length ? args : [iso])); }
    static now() { return Date.parse(iso); }
  };
}
function loadServer(path, context) {
  const exports = {};
  const js = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  vm.runInNewContext(js, { exports, require, Intl, ...context });
  return exports;
}

test("stock photo keeps the same pending operation until the server confirms its rows and revision", async () => {
  let Panel, draft, reloads = 0;
  const messages = [], writes = [];
  const context = {
    HTMLElement: class {}, customElements: { define: (_, implementation) => { Panel = implementation; } },
    uid: () => "one-operation", toast: value => messages.push(value),
    editStoredDraft: async (_, update) => { draft = update(draft); return draft; }
  };
  vm.runInNewContext(read("public/a-bordo/depot-photo.js"), context);
  const panel = new Panel();
  const responses = [null, {}, { ok: false }, { ok: true, rows: 2, revision: 8 },
    { ok: true, rows: 1, revision: 7 }, { ok: true, rows: 1, revision: 8 }];
  Object.assign(panel, {
    active: () => true, draw() {}, closest: () => ({ read() { reloads++; } }),
    mode: "replenish", revision: 7, pendingKey: "test",
    async post(_, body) { writes.push(body); return responses.shift(); }
  });
  await panel.save([{ name: "Arroz", unit: "kg", location: "Tierra", area: "gastronomia", quantity: 2 }]);
  for (let i = 0; i < 4; i++) {
    assert.ok(draft); assert.equal(messages.length, 0); assert.equal(reloads, 0);
    assert.match(panel.message, /pendiente/);
    await panel.save();
  }
  assert.ok(draft); assert.equal(messages.length, 0); await panel.save();
  assert.equal(draft, null); assert.equal(messages.length, 1); assert.equal(reloads, 1);
  assert.equal(writes.length, 6); assert.ok(writes.every(body => body === writes[0]));
});

for (const [instant, expectedDay] of [
  ["2026-12-03T03:30:00Z", "2026-12-02"],
  ["2026-12-03T04:59:59Z", "2026-12-02"],
  ["2026-12-03T05:00:00Z", "2026-12-03"]
]) {
  test("ship day, accounting cut-off and timestamps at " + instant, async () => {
    const Clock = at(instant);
    const ui = { Date: Clock, Intl, document: { addEventListener() {} }, opsReservationsView: () => "" };
    vm.createContext(ui);
    const app = read("public/a-bordo/app.js");
    vm.runInContext(app.slice(0, app.indexOf("const systems")), ui);
    vm.runInContext(read("public/a-bordo/briefs.js"), ui);
    const fmt = new Intl.DateTimeFormat("es-AR",{timeZone:"America/Panama"});
    assert.equal(vm.runInContext("today()", ui), expectedDay);
    assert.equal(vm.runInContext(`date("${instant}")`, ui), fmt.format(new Date(instant)));
    assert.equal(vm.runInContext('date("2026-12-03")', ui), fmt.format(new Date("2026-12-03T12:00:00Z")));
    assert.equal(vm.runInContext(`briefTime("${instant}")`, ui),
      new Date(instant).toLocaleString("es", { dateStyle: "short", timeStyle: "short", timeZone: "America/Panama" }));

    const intake = loadServer("lib/boat-intake.ts", { Date: Clock });
    const data = { date: "2026-12-03", items: [], supplier: "Prueba", currency: "USD", total: 1 };
    const validate = () => intake.validateIntakeApply("expense", data);
    if (expectedDay < data.date) assert.throws(validate, /futura/);
    else assert.doesNotThrow(validate);

    let calls = 0;
    const mocks = {
      "next/server": { NextResponse: { json: (body, options) => ({ body, status: options.status }) } },
      "@/lib/boat-crew-state": { canReadBoatSuppliers: () => true },
      "@supabase/supabase-js": { createClient: () => ({
        rpc: () => ({ abortSignal: async () => { calls++; return { data: { role: "admin" } }; } })
      }) }
    };
    const route = loadServer("app/api/boat-expenses/[operation]/route.ts", {
      Date: Clock, Buffer, AbortSignal, process: { env: { BOAT_CONTROL_SERVER_SECRET: "test" } },
      require: id => mocks[id] || require(id)
    });
    const payment = { boat: "a".repeat(32), key: "00000000-0000-4000-8000-000000000001",
      expenseId: "fixture", version: 0, amount: 1, date: data.date, currency: "USD", payer: "Caja",
      method: "efectivo", reference: "", notes: "", confirmed: true };
    const response = await route.POST({ method: "POST", cookies: { get: () => ({ value: "test" }) },
      headers: { get: name => name === "content-type" ? "application/json" : null },
      text: async () => JSON.stringify(payment) }, { params: { operation: "payment" } });
    assert.equal(response.status, expectedDay < data.date ? 400 : 200);
    assert.equal(calls, expectedDay < data.date ? 0 : 2);
  });
}
