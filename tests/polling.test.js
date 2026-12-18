'use strict';
// Pruebas v8: sondeo continuo, PID clave, envío por ciclo con tope 0.5 s.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function load(file, extra) {
  const sandbox = Object.assign({ console, setTimeout, clearTimeout }, extra || {});
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read(file), sandbox, { filename: file });
  return sandbox;
}

test('PID clave v8 en orden y sin duplicar en lentos', () => {
  const { OBD } = load('obd.js');
  assert.deepEqual([...OBD.KEY_PIDS], ['0C', '11', '0B', '14', '15', '06', '07', '05', '0D']);
  assert.deepEqual([...OBD.FAST_PIDS], [...OBD.KEY_PIDS]);
  for (const pid of OBD.KEY_PIDS) assert.ok(!OBD.SLOW_PIDS.includes(pid), pid);
});

test('app.js: sin pausa, mide poll_ms y avisa al completar ciclo', () => {
  const app = read('app.js');
  assert.match(app, /setTimeout\(pollOnce, 0\)/);
  assert.doesNotMatch(app, /setTimeout\(pollOnce, 120\)/);
  assert.match(app, /OBD\.KEY_PIDS\.slice\(\)/);
  assert.match(app, /LIVE\.onCycle\(state\.lastPollMs\)/);
  assert.match(app, /pollMs: state\.lastPollMs/);
});

test('sw.js usa caché kara-obd2-v8', () => {
  assert.match(read('sw.js'), /kara-obd2-v8/);
  assert.doesNotMatch(read('sw.js'), /kara-obd2-v7/);
});

test('demo responde el PID 15', async () => {
  const { DEMO } = load('demo.js');
  const sim = new DEMO.DemoSim();
  sim.tick(0.5);
  const v = await sim.readPid('15');
  assert.equal(typeof v, 'number');
  assert.ok(v >= 0.1 && v <= 0.9);
});

test('live: onCycle envía con tope 0.5 s y poll_ms en extra', async () => {
  let now = 100000;
  let snapPollMs = 432.1;
  class FakeDate extends Date { static now() { return now; } }
  const sent = [];
  const store = new Map();
  const sandbox = load('live.js', {
    Date: FakeDate,
    navigator: { onLine: true },
    OBD2_CONFIG: { supabaseUrl: 'https://example.test', supabaseAnonKey: 'anon', liveTable: 'obd_live' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    fetch: async (url, opts) => {
      sent.push(JSON.parse(opts.body));
      return { ok: true, status: 201, text: async () => '[]' };
    }
  });
  const LIVE = sandbox.LIVE;
  assert.equal(LIVE.MIN_SEND_MS, 500);
  LIVE.configure({
    getSnapshot: () => ({
      connected: true, sessionId: 's', vehicle: 'demo', vin: null,
      data: { '0C': 900, '15': 0.62 }, dtcs: { stored: [], pending: [] },
      pollMs: snapPollMs, extra: { source: 'test' }
    }),
    onStatus: () => {}
  });
  LIVE.setEnabled(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].extra.poll_ms, 432.1);
  now += 200;
  assert.equal(LIVE.onCycle(210), false);
  now += 300;
  snapPollMs = 480;
  assert.equal(LIVE.onCycle(480), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].extra.poll_ms, 480);
});
