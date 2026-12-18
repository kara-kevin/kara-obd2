// Kara · OBD2 — "Kara en vivo": envía al completar cada ciclo de sondeo (tope: 1 envío cada 0.5 s) a Supabase
// (tabla obd_live) para que Muse la revise en tiempo real y diagnostique.
// Nunca bloquea el tablero: cada envío es independiente, si falla se guarda
// en el teléfono (cola local, máx. 30) y se reintenta. Si Supabase no responde
// varias veces seguidas con internet disponible, se marca "no disponible"
// (proyecto probablemente pausado) y el envío se espacia a 15 s.
(function (global) {
  'use strict';

  var QUEUE_KEY = 'kara.obd2.live.queue.v1';
  var MAX_QUEUE = 30;
  var MIN_SEND_MS = 500; // v8: tope de envío, máximo uno cada 0.5 s
  var SLOW_MS = 15000;
  var FAILS_TO_UNAVAILABLE = 3;

  var cfg = (typeof window !== 'undefined' && window.OBD2_CONFIG) || {};

  var state = {
    enabled: false,
    lastAttemptAt: 0,
    minIntervalMs: MIN_SEND_MS,
    pollMs: null,
    sending: false,
    fails: 0,
    status: 'off', // 'off' | 'live' | 'pending' | 'unavailable'
    lastSentAt: null,
    getSnapshot: null, // function() -> {connected, sessionId, vehicle, vin, data, dtcs, pollMs} | null
    onStatus: null     // function(status, detail)
  };

  function loadQueue() {
    try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); }
    catch (e) { return []; }
  }
  function saveQueue(q) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(0, MAX_QUEUE))); } catch (e) {}
  }
  function queueLen() { return loadQueue().length; }

  function setStatus(s, detail) {
    state.status = s;
    if (typeof state.onStatus === 'function') {
      try { state.onStatus(s, detail || ''); } catch (e) {}
    }
  }

  function round3(v) {
    return typeof v === 'number' && isFinite(v) ? Math.round(v * 1000) / 1000 : null;
  }

  /* Todos los PID leídos hasta ahora (clave hex -> valor), para la columna pids. */
  function buildPids(d) {
    var out = {};
    Object.keys(d || {}).forEach(function (k) {
      var v = round3(d[k]);
      if (v !== null) out[k] = v;
    });
    return out;
  }

  function buildPayload(snap) {
    var d = snap.data || {};
    var dtcs = [];
    if (snap.dtcs) {
      (snap.dtcs.stored || []).forEach(function (c) { if (dtcs.indexOf(c) < 0) dtcs.push(c); });
      (snap.dtcs.pending || []).forEach(function (c) { if (dtcs.indexOf(c) < 0) dtcs.push(c); });
      (snap.dtcs.permanent || []).forEach(function (c) { if (dtcs.indexOf(c) < 0) dtcs.push(c); });
    }
    return {
      session_id: snap.sessionId || null,
      vehicle: snap.vehicle || null,
      vin: snap.vin || null,
      ts: new Date().toISOString(),
      rpm: numOrNull(d['0C']), speed_kmh: numOrNull(d['0D']),
      coolant_c: numOrNull(d['05']), load_pct: numOrNull(d['04']),
      throttle_pct: numOrNull(d['11']),
      stft_pct: numOrNull(d['06']), ltft_pct: numOrNull(d['07']),
      volt: numOrNull(d['42']),
      o2_b1s1_v: round3(d['14']),
      pids: buildPids(d),
      modules: snap.modules || null,
      extra: Object.assign({}, snap.extra || {}, { poll_ms: round3(snap.pollMs != null ? snap.pollMs : state.pollMs) }),
      dtcs: dtcs
    };
  }

  function numOrNull(v) {
    return (typeof v === 'number' && isFinite(v)) ? Math.round(v * 10) / 10 : null;
  }

  function postLive(payload) {
    return fetch(cfg.SUPABASE_URL + '/rest/v1/obd_live', {
      method: 'POST',
      headers: {
        'apikey': cfg.SUPABASE_ANON_KEY,
        'Authorization': 'Bearer ' + cfg.SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(payload)
    });
  }

  function flushQueue() {
    var q = loadQueue();
    if (!q.length) return Promise.resolve();
    // Manda la cola vieja de a una; lo que falle se queda para el siguiente intento.
    var chain = Promise.resolve();
    var remaining = [];
    q.forEach(function (p) {
      chain = chain.then(function () {
        return postLive(p).then(function (resp) {
          if (!resp.ok) remaining.push(p);
        }).catch(function () { remaining.push(p); });
      });
    });
    return chain.then(function () { saveQueue(remaining); });
  }

  function sendOnce() {
    if (state.sending) return false;
    if (!state.enabled) return;
    var snap = null;
    try { snap = (typeof state.getSnapshot === 'function') ? state.getSnapshot() : null; } catch (e) {}
    if (!snap || !snap.connected) {
      setStatus('pending', 'Sin conexión al vehículo: se guarda en el teléfono.');
      return;
    }
    state.sending = true;
    state.lastAttemptAt = Date.now();
    var payload = buildPayload(snap);
    var req;
    try { req = postLive(payload); }
    catch (e) {
      state.fails++;
      enqueue(payload);
      state.sending = false;
      setStatus('pending', 'Sin red: lectura guardada en el teléfono (' + queueLen() + ' pendiente(s)).');
      return;
    }
    req.then(function (resp) {
      state.sending = false;
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      state.fails = 0;
      state.minIntervalMs = MIN_SEND_MS;
      state.lastSentAt = Date.now();
      flushQueue().catch(function () {});
      setStatus('live', 'Kara está viendo en vivo.');
    }).catch(function () {
      state.sending = false;
      state.fails++;
      enqueue(payload);
      if (typeof navigator !== 'undefined' && navigator && navigator.onLine === false) {
        setStatus('pending', 'Sin internet: lectura guardada en el teléfono (' + queueLen() + ' pendiente(s)).');
      } else if (state.fails >= FAILS_TO_UNAVAILABLE) {
        state.minIntervalMs = SLOW_MS;
        setStatus('unavailable', 'Supabase no responde (probablemente el proyecto está pausado). El vivo no está disponible hasta reactivarlo; los datos quedan guardados en el teléfono.');
      } else {
        setStatus('pending', 'La nube no respondió: lectura guardada en el teléfono (' + queueLen() + ' pendiente(s)).');
      }
    });
  }

  function enqueue(payload) {
    var q = loadQueue();
    q.push(payload);
    saveQueue(q);
  }

  // v8: app.js llama esto al completar cada ciclo; el tope descarta ciclos
  // intermedios (el siguiente trae datos frescos) sin encolar lecturas viejas.
  function onCycle(pollMs) {
    if (typeof pollMs === 'number' && isFinite(pollMs)) state.pollMs = pollMs;
    if (!state.enabled || state.sending) return false;
    if (Date.now() - state.lastAttemptAt < state.minIntervalMs) return false;
    sendOnce();
    return true;
  }

  function setEnabled(on) {
    state.enabled = !!on;
    state.lastAttemptAt = 0;
    if (!on) {
      state.fails = 0; state.minIntervalMs = MIN_SEND_MS;
      setStatus('off', 'Vivo apagado.');
      return;
    }
    state.minIntervalMs = MIN_SEND_MS;
    setStatus('pending', 'Conectando el vivo…');
    sendOnce();
    // Sin temporizador: onCycle() envía al completar cada ciclo.
  }

  function configure(opts) {
    if (opts.getSnapshot) state.getSnapshot = opts.getSnapshot;
    if (opts.onStatus) state.onStatus = opts.onStatus;
  }

  function resetSession() {
    state.lastSentAt = null;
  }

  global.LIVE = {
    configure: configure,
    setEnabled: setEnabled,
    resetSession: resetSession,
    buildPayload: buildPayload,
    queueLen: queueLen,
    _state: state,
    // Envía ya un snapshot (verificación automática) sin esperar al siguiente ciclo.
    onCycle: onCycle,
    MIN_SEND_MS: MIN_SEND_MS,
    sendSnapshot: sendOnce,
    _sendOnce: sendOnce
  };
})(typeof window !== 'undefined' ? window : globalThis);
