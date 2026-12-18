// OBD2 Escáner — app principal (PWA, móvil, español).
// Modos: BLE real (Veepeak OBDCheck BLE+ u otro ELM327 BLE) o demo (simulador).
// Los datos se guardan en el teléfono (localStorage); la subida a Supabase
// es opcional y nunca bloquea: si el proyecto está pausado o no hay internet,
// la sesión queda marcada "pendiente" y se reintenta con "Sincronizar".
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var cfg = window.OBD2_CONFIG;
  var OBD = window.OBD;

  // Servicios BLE conocidos para adaptadores ELM327 (se prueban en orden).
  // tx = característica que notifica (adaptador -> app);
  // rx = característica de escritura (app -> adaptador).
  var BLE_SERVICES = [
    // Vgate iCar Pro / iCar Pro 2S: servicio 18F0, notifica en 2AF0
    // y recibe escritura en 2AF1 (verificado en adaptadores reales).
    { name: 'Vgate 18F0', service: '000018f0-0000-1000-8000-00805f9b34fb',
      rx: '00002af1-0000-1000-8000-00805f9b34fb', tx: '00002af0-0000-1000-8000-00805f9b34fb' },
    { name: 'Nordic UART', service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
      rx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', tx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e' },
    { name: 'FFF0', service: '0000fff0-0000-1000-8000-00805f9b34fb',
      rx: '0000fff2-0000-1000-8000-00805f9b34fb', tx: '0000fff1-0000-1000-8000-00805f9b34fb' },
    { name: 'FFE0 (HM-10)', service: '0000ffe0-0000-1000-8000-00805f9b34fb',
      rx: '0000ffe1-0000-1000-8000-00805f9b34fb', tx: '0000ffe1-0000-1000-8000-00805f9b34fb' }
  ];

  var state = {
    mode: null,            // 'ble' | 'demo' | null
    connected: false,
    elm: null,             // instancia Elm327 (BLE)
    demo: null,            // instancia DemoSim
    device: null,          // BluetoothDevice
    txChar: null, rxChar: null,
    vehicle: localStorage.getItem(cfg.VEHICLE_KEY) || 'ram2500',
    vin: null,
    protocol: null,
    data: {},              // últimos valores por PID
    dtcs: { stored: [], pending: [], permanent: [] },
    freezeDtc: null,
    session: null,         // { start, samples, maxRpm, maxSpeed, maxCoolant, dtcs:Set }
    polling: false,
    slowIdx: 0,
    supportedPids: [],
    pidQueue: [],
    modules: null,
    readiness: null,
    mode06: null,
    vehicleInfo: null,
    freezeFrame: null,
    verification: null,
    verificationSnapshotPending: false,
    verifying: false,
    demoTimer: null,
    lastPollMs: null
  };

  // ---------- Utilidades ----------
  function fmt(v, digits) {
    if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) return '—';
    return Number(v).toFixed(digits === undefined ? 0 : digits);
  }
  function fmtDuration(ms) {
    var s = Math.floor(ms / 1000);
    var m = Math.floor(s / 60); s = s % 60;
    return (m > 0 ? m + ' min ' : '') + s + ' s';
  }
  function fmtDate(ts) {
    return new Date(ts).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function setStatus(text, cls) {
    var el = $('status-pill');
    el.textContent = text;
    el.className = 'pill ' + (cls || '');
  }
  function log(msg, isError) {
    var el = $('conn-log');
    if (!el) return;
    var line = document.createElement('div');
    line.textContent = new Date().toLocaleTimeString('es-MX') + ' · ' + msg;
    if (isError) line.style.color = '#ff6b5e';
    el.prepend(line);
    while (el.children.length > 12) el.removeChild(el.lastChild);
  }

  // ---------- Vistas ----------
  var VIEWS = ['conectar', 'tablero', 'codigos', 'diagnostico', 'telemetria', 'codificacion', 'modulos', 'live', 'historial'];
  function showView(name) {
    VIEWS.forEach(function (v) {
      $('view-' + v).classList.toggle('active', v === name);
    });
    document.querySelectorAll('#nav button[data-view]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === name);
    });
    if (name === 'historial') renderHistory();
    if (name === 'telemetria') { window.TELEM.drawAll(); window.TELEM.mmRender($('minmax-out')); window.TELEM.timerRender($('t0100-value'), $('t0100-state'), $('t0100-best'), Date.now()); }
  }

  // ---------- Sesiones (local) ----------
  function loadSessions() {
    try { return JSON.parse(localStorage.getItem(cfg.STORAGE_KEY) || '[]'); }
    catch (e) { return []; }
  }
  function saveSessions(list) {
    try { localStorage.setItem(cfg.STORAGE_KEY, JSON.stringify(list)); } catch (e) { /* almacenamiento lleno */ }
  }

  function startSession() {
    state.session = {
      id: 's' + Date.now(),
      start: Date.now(), end: null,
      vehicle: state.vehicle,
      mode: state.mode,
      vin: state.vin || null,
      samples: 0, maxRpm: 0, maxSpeed: 0, maxCoolant: null,
      dtcs: [],
      synced: false
    };
    window.TELEM.reset();
    window.LIVE.resetSession();
  }

  function endSession(save) {
    if (!state.session) return null;
    var s = state.session;
    s.end = Date.now();
    s.durationMs = s.end - s.start;
    s.dtcs = state.dtcs.stored.slice();
    state.session = null;
    if (save && s.samples >= 3) {
      var list = loadSessions();
      list.unshift(s);
      saveSessions(list.slice(0, 50)); // máximo 50 sesiones locales
      syncSession(s); // intento opcional, no bloquea
      return s;
    }
    return null;
  }

  // ---------- Supabase (opcional, REST, sin dependencias) ----------
  function supabaseFetch(path, body) {
    return fetch(cfg.SUPABASE_URL + '/rest/v1/' + path, {
      method: 'POST',
      headers: {
        'apikey': cfg.SUPABASE_ANON_KEY,
        'Authorization': 'Bearer ' + cfg.SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(body)
    });
  }

  function syncSession(s) {
    if (!navigator.onLine) { markSyncState(); return; }
    var payload = {
      id: s.id, started_at: new Date(s.start).toISOString(),
      ended_at: new Date(s.end).toISOString(),
      vehicle: s.vehicle, mode: s.mode, vin: s.vin,
      duration_s: Math.round((s.durationMs || 0) / 1000),
      samples: s.samples, max_rpm: s.maxRpm, max_speed_kmh: s.maxSpeed,
      max_coolant_c: s.maxCoolant, dtcs: s.dtcs
    };
    var req;
    try { req = supabaseFetch('obd_sessions', payload); }
    catch (e) { markSyncState(); return; } // sin fetch/red: queda pendiente
    req.then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      // Marca como sincronizada en local.
      var list = loadSessions();
      var found = list.find(function (x) { return x.id === s.id; });
      if (found) { found.synced = true; saveSessions(list); }
      markSyncState();
    }).catch(function () {
      // Proyecto pausado / sin red: queda pendiente, se reintenta luego.
      markSyncState();
    });
  }

  function syncPending() {
    var list = loadSessions();
    var pending = list.filter(function (s) { return !s.synced; });
    if (!pending.length) { $('sync-msg').textContent = 'No hay sesiones pendientes.'; return; }
    $('sync-msg').textContent = 'Subiendo ' + pending.length + '…';
    var done = 0, ok = 0;
    pending.forEach(function (s) {
      var req;
      try {
        req = supabaseFetch('obd_sessions', {
          id: s.id, started_at: new Date(s.start).toISOString(),
          ended_at: new Date(s.end).toISOString(),
          vehicle: s.vehicle, mode: s.mode, vin: s.vin,
          duration_s: Math.round((s.durationMs || 0) / 1000),
          samples: s.samples, max_rpm: s.maxRpm, max_speed_kmh: s.maxSpeed,
          max_coolant_c: s.maxCoolant, dtcs: s.dtcs
        });
      } catch (e) { done++; if (done === pending.length) { $('sync-msg').textContent = 'No se pudo subir (¿proyecto pausado o sin internet?). Quedan en el teléfono.'; markSyncState(); renderHistory(); } return; }
      req.then(function (resp) {
        if (resp.ok) { ok++; var l = loadSessions(); var f = l.find(function (x) { return x.id === s.id; }); if (f) { f.synced = true; saveSessions(l); } }
      }).catch(function () {}).finally(function () {
        done++;
        if (done === pending.length) {
          $('sync-msg').textContent = ok ? ('Sincronizadas ' + ok + ' de ' + pending.length + '.') : 'No se pudo subir (¿proyecto pausado o sin internet?). Quedan en el teléfono.';
          markSyncState(); renderHistory();
        }
      });
    });
  }

  function markSyncState() {
    var pending = loadSessions().filter(function (s) { return !s.synced; }).length;
    $('sync-pending').textContent = pending ? (pending + ' pendiente(s)') : 'Todo sincronizado';
    $('sync-pending').className = 'badge ' + (pending ? 'warn' : 'ok');
  }

  // ---------- Resumen para compartir ----------
  function sessionSummary(s) {
    var veh = (cfg.VEHICLES.find(function (v) { return v.id === s.vehicle; }) || {}).label || s.vehicle;
    var lines = [
      'Kara OBD2 · ' + veh,
      'Fecha: ' + new Date(s.start).toLocaleString('es-MX'),
      s.vin ? ('VIN: ' + s.vin) : null,
      'Duración: ' + fmtDuration(s.durationMs || 0) + ' · Muestras: ' + s.samples,
      'RPM máx: ' + s.maxRpm + ' · Vel. máx: ' + s.maxSpeed + ' km/h · Refrigerante máx: ' + (s.maxCoolant === null ? '—' : s.maxCoolant + ' °C'),
      s.dtcs.length ? ('Códigos: ' + s.dtcs.map(function (c) { return c + ' — ' + window.DTC.describe(c); }).join(' | ')) : 'Sin códigos de falla.'
    ];
    return lines.filter(Boolean).join('\n');
  }

  function shareText(text) {
    if (navigator.share) {
      navigator.share({ title: 'Resumen Kara OBD2', text: text }).catch(function () { /* cancelado */ });
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        alert('Resumen copiado. Pégalo donde quieras (por ejemplo, en el chat con Muse).');
      }).catch(function () { alert(text); });
    } else {
      alert(text);
    }
  }

  // Comparte el resumen de la sesión activa (botones en Tablero y Kara en vivo).
  function shareCurrentSession() {
    if (!state.session) { alert('No hay sesión activa.'); return; }
    var s = Object.assign({}, state.session, { end: Date.now(), durationMs: Date.now() - state.session.start, dtcs: state.dtcs.stored.slice() });
    shareText(sessionSummary(s));
  }

  // ---------- Tablero ----------
  function renderDash() {
    var d = state.data;
    $('g-rpm').textContent = fmt(d['0C']);
    $('g-rpm-bar').style.width = Math.min(100, (d['0C'] || 0) / 6000 * 100) + '%';
    $('g-speed').textContent = fmt(d['0D']);
    $('t-coolant').textContent = fmt(d['05']) + ' °C';
    $('t-coolant').parentElement.classList.toggle('warn', (d['05'] || 0) >= 98);
    $('t-coolant').parentElement.classList.toggle('bad', (d['05'] || 0) >= 106);
    $('t-iat').textContent = fmt(d['0F']) + ' °C';
    $('t-throttle').textContent = fmt(d['11']) + ' %';
    $('t-load').textContent = fmt(d['04']) + ' %';
    $('t-fuel').textContent = fmt(d['2F']) + ' %';
    $('t-fuel').parentElement.classList.toggle('warn', (d['2F'] !== undefined && d['2F'] < 15));
    $('t-volt').textContent = fmt(d['42'], 1) + ' V';
    $('t-volt').parentElement.classList.toggle('warn', (d['42'] !== undefined && d['42'] < 12.6));
    $('t-maf').textContent = fmt(d['10'], 1) + ' g/s';
    $('t-stft').textContent = fmt(d['06'], 1) + ' %';
    $('t-ltft').textContent = fmt(d['07'], 1) + ' %';
    $('t-o2').textContent = fmt(d['14'], 2) + ' V';
    if (state.session) {
      $('sess-info').textContent = 'Sesión: ' + fmtDuration(Date.now() - state.session.start) + ' · ' + state.session.samples + ' lecturas';
    } else {
      $('sess-info').textContent = 'Sin sesión activa';
    }
    // Alerta de códigos en el tablero.
    var n = state.dtcs.stored.length;
    $('dtc-alert').classList.toggle('hidden', n === 0);
    $('dtc-alert').textContent = n ? ('⚠ ' + n + ' código(s) de falla — ver pestaña Códigos') : '';
  }

  // ---------- Bucle de lectura ----------
  function source() {
    return state.mode === 'demo' ? state.demo : state.elm;
  }

  /* Cola de rotación: primero los PID lentos del tablero que sí soporta el
     vehículo (incluye O2 B1S1 '14') y después TODOS los demás PID
     soportados descubiertos, para que pids (jsonb) se llene completo. */
  function buildPidQueue() {
    var supported = state.supportedPids || [];
    var mask = ['00', '20', '40', '60', '80', 'A0', 'C0'];
    var queue = [];
    OBD.SLOW_PIDS.forEach(function (pid) {
      if (!supported.length || supported.indexOf(pid) >= 0) queue.push(pid);
    });
    supported.forEach(function (pid) {
      if (OBD.KEY_PIDS.indexOf(pid) < 0 && queue.indexOf(pid) < 0 && mask.indexOf(pid) < 0) queue.push(pid);
    });
    state.pidQueue = queue;
    state.slowIdx = 0;
    return queue;
  }

  async function discoverPids(src) {
    if (!src || typeof src.discoverSupportedPids !== 'function') { buildPidQueue(); return; }
    try {
      state.supportedPids = await src.discoverSupportedPids();
      log('PID soportados: ' + state.supportedPids.length + ' (' + state.supportedPids.join(' ') + ')');
      if (state.supportedPids.indexOf('14') >= 0) log('Sensor O2 B1S1 (PID 14) soportado.');
    } catch (e) {
      state.supportedPids = [];
      log('No se pudieron descubrir los PID soportados; se usa la rotación lenta.', true);
    }
    buildPidQueue();
  }

  async function pollOnce() {
    var cycleStart = performance.now();
    if (!state.polling || !state.connected) return;
    var src = source();
    if (!src) return;
    var pids = OBD.KEY_PIDS.slice();
    var queue = state.pidQueue && state.pidQueue.length ? state.pidQueue : OBD.SLOW_PIDS;
    // Un solo PID lento rotativo por ciclo, para no retrasar los clave.
    for (var q = 0; q < 1 && q < queue.length; q++) {
      pids.push(queue[state.slowIdx % queue.length]);
      state.slowIdx++;
    }
    for (var i = 0; i < pids.length; i++) {
      if (!state.polling || !state.connected) return;
      try {
        var v = await src.readPid(pids[i]);
        if (v !== null && v !== undefined) {
          state.data[pids[i]] = v;
          if (state.session) {
            state.session.samples++;
            if (pids[i] === '0C') state.session.maxRpm = Math.max(state.session.maxRpm, Math.round(v));
            if (pids[i] === '0D') state.session.maxSpeed = Math.max(state.session.maxSpeed, Math.round(v));
            if (pids[i] === '05') state.session.maxCoolant = state.session.maxCoolant === null ? Math.round(v) : Math.max(state.session.maxCoolant, Math.round(v));
          }
        }
      } catch (e) {
        // Un PID sin respuesta no detiene el resto (algunos vehículos no los soportan).
      }
    }
    renderDash();
    // Telemetría: gráficas, mínimos/máximos y cronómetro 0-100.
    window.TELEM.push(state.data);
    window.TELEM.timerUpdate(state.data['0D'], Date.now());
    if ($('view-telemetria').classList.contains('active')) {
      window.TELEM.drawAll();
      window.TELEM.mmRender($('minmax-out'));
      window.TELEM.timerRender($('t0100-value'), $('t0100-state'), $('t0100-best'), Date.now());
    }
    state.lastPollMs = Math.round((performance.now() - cycleStart) * 10) / 10;
    if (state.polling && window.LIVE && window.LIVE.onCycle) window.LIVE.onCycle(state.lastPollMs);
    // v8: sondeo continuo, sin pausa entre ciclos (0 ms solo cede el hilo).
    setTimeout(pollOnce, 0);
  }

  function startPolling() {
    state.polling = true;
    if (state.mode === 'demo') {
      state.demoTimer = setInterval(function () { if (state.demo) state.demo.tick(); }, 500);
    }
    pollOnce();
  }

  function stopPolling() {
    state.polling = false;
    if (state.demoTimer) { clearInterval(state.demoTimer); state.demoTimer = null; }
  }

  // ---------- BLE ----------
  function bleSupported() {
    return !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
  }

  async function connectBle() {
    if (!bleSupported()) {
      alert('Este navegador no tiene Web Bluetooth. Usa Chrome en Android.');
      return;
    }
    try {
      log('Buscando adaptador BLE… (enciende el switch y el Bluetooth)');
      setStatus('Buscando…', 'warn');
      var device = await navigator.bluetooth.requestDevice({
        filters: [
          { namePrefix: 'OBD' }, { namePrefix: 'Veepeak' }, { namePrefix: 'ELM' },
          { namePrefix: 'OBDII' }, { namePrefix: 'OBDCheck' }, { namePrefix: 'Vgate' },
          { namePrefix: 'iCar' },
          // Los Vgate iCar Pro / 2S se anuncian como IOS-Vlink / Android-Vlink.
          { namePrefix: 'IOS-Vlink' }, { namePrefix: 'Android-Vlink' },
          { namePrefix: 'vLinker' }, { namePrefix: 'Vlink' }
        ],
        optionalServices: BLE_SERVICES.map(function (s) { return s.service; })
      });
      state.device = device;
      log('Adaptador: ' + (device.name || 'sin nombre'));
      var server = await device.gatt.connect();
      log('GATT conectado, buscando servicio ELM327…');

      var found = null;
      for (var i = 0; i < BLE_SERVICES.length; i++) {
        try {
          var svc = await server.getPrimaryService(BLE_SERVICES[i].service);
          var chars = await svc.getCharacteristics();
          var rx = null, tx = null;
          chars.forEach(function (c) {
            var uuid = c.uuid.toLowerCase();
            var want = BLE_SERVICES[i];
            if (uuid === want.tx.toLowerCase() && (c.properties.notify || c.properties.indicate)) tx = c;
            if (uuid === want.rx.toLowerCase() && (c.properties.write || c.properties.writeWithoutResponse)) rx = c;
          });
          // Algunos adaptadores usan la misma característica para leer y escribir,
          // y otros numeran distinto sus características: si el UUID esperado no
          // apareció, se toma cualquier característica que notifique y cualquiera
          // que acepte escritura dentro de este servicio serie.
          if (!tx) tx = chars.filter(function (c) {
            return c.properties.notify || c.properties.indicate;
          })[0] || null;
          if (!rx) rx = chars.filter(function (c) {
            return c.properties.write || c.properties.writeWithoutResponse;
          })[0] || null;
          if (tx && rx) { found = { svcName: BLE_SERVICES[i].name, tx: tx, rx: rx }; break; }
        } catch (e) { /* este servicio no está, probar el siguiente */ }
      }
      if (!found) throw new Error('No se encontró el servicio serie del adaptador.');

      state.txChar = found.tx; state.rxChar = found.rx;
      log('Servicio ' + found.svcName + ' listo.');

      var decoder = new TextDecoder();
      var elm = new OBD.Elm327(async function (text) {
        var data = new TextEncoder().encode(text);
        if (state.rxChar.properties.writeWithoutResponse) {
          await state.rxChar.writeValueWithoutResponse(data);
        } else {
          await state.rxChar.writeValue(data);
        }
      });
      state.elm = elm;
      await state.txChar.startNotifications();
      state.txChar.addEventListener('characteristicvaluechanged', function (ev) {
        elm.onData(decoder.decode(ev.target.value, { stream: true }));
      });
      device.addEventListener('gattserverdisconnected', function () {
        if (state.mode === 'ble') { log('Adaptador desconectado.', true); disconnect('Adaptador desconectado.'); }
      });

      log('Enviando inicio ELM327 (ATZ, protocolo automático)…');
      var info = await elm.init();
      state.protocol = info.protocol;
      state.mode = 'ble';
      state.connected = true;
      log('Protocolo: ' + state.protocol);
      try {
        state.vin = await elm.readVin();
        await discoverPids(elm);
        log(state.vin ? ('VIN: ' + state.vin) : 'VIN no disponible en este vehículo.');
      } catch (e) { log('VIN no disponible.'); }
      startSession();
      setStatus('Conectado · BLE', 'ok');
      $('conn-info').innerHTML = '<strong>Adaptador:</strong> ' + escapeHtml(device.name || 'ELM327 BLE') +
        '<br><strong>Protocolo:</strong> ' + escapeHtml(state.protocol) +
        '<br><strong>VIN:</strong> ' + escapeHtml(state.vin || 'no disponible');
      $('btn-connect-ble').disabled = true;
      $('btn-demo').disabled = true;
      $('btn-disconnect').disabled = false;
      log('Leyendo datos en vivo…');
      startPolling();
      showView('tablero');
    } catch (e) {
      if (e && e.name === 'NotFoundError') { log('Búsqueda cancelada.'); setStatus('Desconectado', ''); return; }
      if (state.device && state.device.gatt && state.device.gatt.connected) {
        try { state.device.gatt.disconnect(); } catch (err) {}
      }
      state.device = null; state.elm = null;
      log('Error: ' + (e && e.message ? e.message : e), true);
      setStatus('Error de conexión', 'bad');
      alert('No se pudo conectar: ' + (e && e.message ? e.message : e));
    }
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- Demo ----------
  function startDemo() {
    state.demo = new window.DemoSim();
    state.mode = 'demo';
    state.connected = true;
    state.protocol = 'Simulado (demo)';
    state.vin = state.demo.vin;
    state.data = {};
    state.dtcs = { stored: [], pending: [], permanent: [] };
    startSession();
    setStatus('Modo demo', 'warn');
    $('conn-info').innerHTML = '<strong>Modo demo:</strong> datos simulados de manejo, sin adaptador.' +
      '<br><strong>Protocolo:</strong> ISO 15765-4 CAN 11/500 (simulado)' +
      '<br><strong>VIN:</strong> ' + escapeHtml(state.vin) + ' (ejemplo)';
    $('btn-connect-ble').disabled = true;
    $('btn-demo').disabled = true;
    $('btn-disconnect').disabled = false;
    $('demo-fault-box').classList.remove('hidden');
    log('Modo demo: simulando manejo. Usa "Simular falla" en Códigos para probar DTCs.');
    startPolling();
    showView('tablero');
  }

  function disconnect(reason) {
    stopPolling();
    window.TELEM.reset();
    window.LIVE.setEnabled(false);
    var tog = $('live-toggle');
    if (tog) tog.checked = false;
    var saved = endSession(true);
    if (state.device && state.device.gatt && state.device.gatt.connected) {
      try { state.device.gatt.disconnect(); } catch (e) {}
    }
    state.mode = null; state.connected = false;
    state.elm = null; state.demo = null; state.device = null;
    state.vin = null; state.protocol = null;
    state.data = {};
    state.dtcs = { stored: [], pending: [], permanent: [] };
    state.freezeDtc = null;
    state.modules = null; state.readiness = null; state.mode06 = null;
    state.vehicleInfo = null; state.freezeFrame = null;
    state.verification = null; state.verificationSnapshotPending = false;
    setStatus('Desconectado', '');
    $('conn-info').innerHTML = 'Sin conexión.';
    $('btn-connect-ble').disabled = false;
    $('btn-demo').disabled = false;
    $('btn-disconnect').disabled = true;
    $('demo-fault-box').classList.add('hidden');
    renderDash(); renderDtcs();
    if (saved) log('Sesión guardada en el historial (' + fmtDuration(saved.durationMs) + ').');
    if (reason) log(reason);
    markSyncState();
  }

  // ---------- Códigos ----------
  async function readDtcs() {
    var src = source();
    if (!src || !state.connected) { alert('Conéctate primero (BLE o modo demo).'); return; }
    $('btn-read-dtc').disabled = true;
    $('dtc-list').innerHTML = '<p class="muted">Leyendo códigos…</p>';
    try {
      var stored = await src.readDtcs('03');
      var pending = [];
      try { pending = await src.readDtcs('07'); } catch (e) {}
      var permanent = [];
      try { permanent = await src.readDtcs('0A'); } catch (e) {}
      var freeze = null;
      try { freeze = await src.readFreezeDtc(); } catch (e) {}
      state.dtcs = { stored: stored, pending: pending, permanent: permanent };
      state.freezeDtc = freeze;
      log('Códigos leídos: ' + stored.length + ' guardado(s), ' + pending.length + ' pendiente(s), ' + permanent.length + ' permanente(s).');
    } catch (e) {
      $('dtc-list').innerHTML = '<p class="notice error">No se pudieron leer los códigos: ' + escapeHtml(e.message || e) + '</p>';
    } finally {
      $('btn-read-dtc').disabled = false;
      renderDtcs(); renderDash();
    }
  }

  function renderDtcs() {
    var list = $('dtc-list');
    var s = state.dtcs.stored, p = state.dtcs.pending, perm = state.dtcs.permanent || [];
    if (!state.connected && !s.length && !p.length && !perm.length) {
      list.innerHTML = '<p class="muted">Conéctate y pulsa “Leer códigos”.</p>';
    } else if (!s.length && !p.length && !perm.length) {
      list.innerHTML = '<p class="notice ok">Sin códigos de falla. El sistema no reporta problemas.</p>';
    } else {
      var html = '';
      s.forEach(function (c) {
        html += '<div class="dtc-item"><strong>' + c + '</strong> · ' + escapeHtml(window.DTC.describe(c)) + ' <span class="badge bad">Guardado</span></div>';
      });
      p.forEach(function (c) {
        if (s.indexOf(c) < 0) html += '<div class="dtc-item"><strong>' + c + '</strong> · ' + escapeHtml(window.DTC.describe(c)) + ' <span class="badge warn">Pendiente</span></div>';
      });
      perm.forEach(function (c) {
        if (s.indexOf(c) < 0 && p.indexOf(c) < 0) html += '<div class="dtc-item"><strong>' + c + '</strong> · ' + escapeHtml(window.DTC.describe(c)) + ' <span class="badge red">Permanente</span></div>';
      });
      list.innerHTML = html;
    }
    $('freeze-line').textContent = state.freezeDtc
      ? ('Freeze frame: el código que encendió el testigo fue ' + state.freezeDtc + ' — ' + window.DTC.describe(state.freezeDtc))
      : '';
    $('btn-clear-dtc').disabled = !(s.length || p.length);
  }

  async function clearDtcs() {
    var src = source();
    if (!src) return;
    if (!confirm('¿Borrar los códigos de falla? Esto apaga el testigo Check Engine. Hazlo solo después de anotar los códigos.')) return;
    $('btn-clear-dtc').disabled = true;
    try {
      var ok = await src.clearDtcs();
      if (ok) {
        state.dtcs = { stored: [], pending: [], permanent: [] };
        state.freezeDtc = null;
        log('Códigos borrados.');
        renderDtcs(); renderDash();
      } else {
        alert('El adaptador no confirmó el borrado. Inténtalo de nuevo.');
      }
    } catch (e) {
      alert('No se pudieron borrar: ' + (e.message || e));
    } finally {
      $('btn-clear-dtc').disabled = false;
    }
  }

  // ---------- Diagnóstico profundo ----------
  function needSource() {
    var src = source();
    if (!src || !state.connected) { alert('Conéctate primero (BLE o modo demo).'); return null; }
    return src;
  }

  async function readReadiness() {
    var src = needSource(); if (!src) return;
    var out = $('readiness-out');
    out.innerHTML = '<p class="muted">Leyendo monitores…</p>';
    try {
      var data = await src.readReadiness();
      state.readiness = data;
      out.innerHTML = window.DIAG.renderReadiness(data);
      log('Monitores leídos: testigo ' + (data && data.mil ? 'PRENDIDO' : 'apagado') + '.');
    } catch (e) {
      out.innerHTML = '<p class="notice error">No se pudieron leer los monitores: ' + escapeHtml(e.message || e) + '</p>';
    }
  }

  async function readAllDtcs() {
    var src = needSource(); if (!src) return;
    var out = $('dtc-all-out');
    out.innerHTML = '<p class="muted">Leyendo códigos…</p>';
    try {
      var stored = await src.readDtcs('03');
      var pending = [];
      try { pending = await src.readDtcs('07'); } catch (e) {}
      var permanent = [];
      try { permanent = await src.readDtcs('0A'); } catch (e) {}
      state.dtcs = { stored: stored, pending: pending, permanent: permanent };
      out.innerHTML = window.DIAG.renderDtcsByType(state.dtcs);
      renderDtcs(); renderDash();
    } catch (e) {
      out.innerHTML = '<p class="notice error">No se pudieron leer los códigos: ' + escapeHtml(e.message || e) + '</p>';
    }
  }

  async function readMode06() {
    var src = needSource(); if (!src) return;
    var out = $('mode06-out');
    out.innerHTML = '<p class="muted">Leyendo pruebas Modo 06…</p>';
    try {
      var list = await src.readMode06();
      state.mode06 = list;
      out.innerHTML = window.DIAG.renderMode06(list);
      log('Modo 06: ' + list.length + ' prueba(s).');
    } catch (e) {
      out.innerHTML = '<p class="notice error">No se pudieron leer las pruebas: ' + escapeHtml(e.message || e) + '</p>';
    }
  }

  async function readVehicleInfo() {
    var src = needSource(); if (!src) return;
    var out = $('vehicle-info-out');
    out.innerHTML = '<p class="muted">Leyendo info del vehículo…</p>';
    try {
      var info = await src.readVehicleInfo();
      state.vehicleInfo = info;
      if (info && info.vin) state.vin = info.vin;
      out.innerHTML = window.DIAG.renderVehicleInfo(info);
    } catch (e) {
      out.innerHTML = '<p class="notice error">No se pudo leer la información: ' + escapeHtml(e.message || e) + '</p>';
    }
  }

  // ---------- Codificación (solo lectura) ----------
  async function readModules() {
    var src = needSource(); if (!src) return;
    var modOut = $('modules-out'), codOut = $('coding-out');
    modOut.innerHTML = '<p class="muted">Leyendo módulos…</p>';
    codOut.innerHTML = '<p class="muted">Leyendo codificación…</p>';
    try {
      if (state.mode === 'demo') {
        var demoInfo = await src.readVehicleInfo();
        demoInfo.protocol = state.protocol;
        modOut.innerHTML = window.CODING.renderModules(demoInfo);
      state.modules = demoInfo;
        codOut.innerHTML = window.CODING.renderSample();
        log('Módulos leídos (demo).');
        return;
      }
      // Vehículo real: pausar el sondeo mientras se cambian encabezados.
      var info = await src.readVehicleInfo();
      state.vehicleInfo = info;
      if (info && info.vin) state.vin = info.vin;
      info.protocol = state.protocol;
      var isCan = /CAN/i.test(state.protocol || '');
      if (isCan && state.elm) {
        var wasPolling = state.polling;
        stopPolling();
        try {
          var uds = await window.CODING.readUdsIds(state.elm);
          info.uds = uds;
          info.udsAttempted = true;
        } catch (e) {
          info.udsAttempted = true;
        } finally {
          try { await state.elm.init(); } catch (e) { /* restaurar lo mejor posible */ }
          if (state.connected && wasPolling) startPolling();
        }
      }
      modOut.innerHTML = window.CODING.renderModules(info);
      state.modules = info;
      codOut.innerHTML = '<p class="muted">La codificación larga solo se muestra cuando el módulo la entrega por UDS. En este vehículo, usa la información de arriba (VIN / CALID / CVN) para identificar el módulo exacto.</p>';
      log('Módulos leídos.');
    } catch (e) {
      modOut.innerHTML = '<p class="notice error">No se pudieron leer los módulos: ' + escapeHtml(e.message || e) + '</p>';
      codOut.innerHTML = '<p class="muted">Sin datos de codificación.</p>';
    }
  }

  // ---------- Módulos (escaneo de ECUs, solo lectura) ----------
  async function scanModules() {
    var src = needSource(); if (!src) return;
    var out = $('modules-scan-out');
    var btn = $('btn-scan-modules');
    btn.disabled = true;
    var veh = (cfg.VEHICLES.find(function (v) { return v.id === state.vehicle; }) || {}).label || state.vehicle;
    var meta = { vehicleId: state.vehicle, vehicleLabel: veh, protocol: state.protocol, demo: state.mode === 'demo' };
    var onProgress = function (done, total, mod) {
      out.innerHTML = '<p class="muted">Escaneando ' + done + ' de ' + total + '… (' + escapeHtml(mod.name) + ')</p>';
    };
    try {
      var results;
      if (state.mode === 'demo') {
        results = await window.MODULES.scanDemo(state.vehicle, onProgress, 150);
        out.innerHTML = window.MODULES.renderResults(results, meta);
        state.modules = results;
        log('Módulos escaneados (demo).');
      } else {
        // Vehículo real: pausar el sondeo mientras se cambian encabezados.
        var wasPolling = state.polling;
        stopPolling();
        try {
          results = await window.MODULES.probeAll(state.elm, state.protocol, state.vehicle, onProgress);
        } finally {
          try { await state.elm.init(); } catch (e) { /* restaurar lo mejor posible */ }
          if (state.connected && wasPolling) startPolling();
        }
        out.innerHTML = window.MODULES.renderResults(results, meta);
        state.modules = results;
        var nOk = results.filter(function (r) { return r.status === 'responde'; }).length;
        log('Módulos escaneados: ' + nOk + ' de ' + results.length + ' responden.');
      }
    } catch (e) {
      out.innerHTML = '<p class="notice error">No se pudo completar el escaneo: ' + escapeHtml(e.message || e) + '</p>';
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Historial ----------
  function renderHistory() {
    var list = loadSessions();
    var el = $('hist-list');
    markSyncState();
    if (!list.length) { el.innerHTML = '<p class="muted">Aún no hay sesiones guardadas.</p>'; return; }
    el.innerHTML = '';
    list.forEach(function (s) {
      var div = document.createElement('div');
      div.className = 'list-item';
      var veh = (cfg.VEHICLES.find(function (v) { return v.id === s.vehicle; }) || {}).label || s.vehicle;
      div.innerHTML =
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<strong>' + escapeHtml(veh) + '</strong>' +
        '<span class="muted small">' + fmtDate(s.start) + '</span></div>' +
        '<div class="muted small">' + fmtDuration(s.durationMs || 0) + ' · ' + (s.mode === 'demo' ? 'Demo' : 'BLE') +
        ' · RPM máx ' + s.maxRpm + ' · Vel. máx ' + s.maxSpeed + ' km/h' +
        ' · ' + (s.dtcs && s.dtcs.length ? (s.dtcs.length + ' código(s): ' + s.dtcs.join(', ')) : 'sin códigos') +
        ' · ' + (s.synced ? 'Sincronizado' : 'Solo en el teléfono') + '</div>' +
        '<div style="margin-top:8px">' +
        '<button class="btn btn-ghost btn-small" data-share="' + s.id + '">Compartir resumen</button> ' +
        '<button class="btn btn-ghost btn-small" data-del="' + s.id + '">Borrar</button></div>';
      el.appendChild(div);
    });
    el.querySelectorAll('[data-share]').forEach(function (b) {
      b.addEventListener('click', function () {
        var s = loadSessions().find(function (x) { return x.id === b.dataset.share; });
        if (s) shareText(sessionSummary(s));
      });
    });
    el.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('¿Borrar esta sesión del historial?')) return;
        saveSessions(loadSessions().filter(function (x) { return x.id !== b.dataset.del; }));
        renderHistory();
      });
    });
  }

  // ---------- Inicio ----------
  function init() {
    // Selector de vehículo.
    var sel = $('vehicle');
    cfg.VEHICLES.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v.id; o.textContent = v.label;
      if (v.id === state.vehicle) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () {
      state.vehicle = sel.value;
      localStorage.setItem(cfg.VEHICLE_KEY, sel.value);
    });

    document.querySelectorAll('#nav button[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { showView(b.dataset.view); });
    });

    $('btn-connect-ble').addEventListener('click', connectBle);
    $('btn-demo').addEventListener('click', startDemo);
    $('btn-disconnect').addEventListener('click', function () { disconnect(); });
    $('btn-end-session').addEventListener('click', function () {
      var s = endSession(true);
      if (s) { alert('Sesión guardada en Historial.'); renderHistory(); }
      else alert('La sesión fue muy corta, no se guardó.');
      stopPolling(); // deja de leer; la conexión sigue para seguir viendo
      state.polling = false;
    });
    $('btn-share-live').addEventListener('click', shareCurrentSession);
    $('btn-share-live2').addEventListener('click', shareCurrentSession);
    $('btn-read-dtc').addEventListener('click', readDtcs);
    $('btn-clear-dtc').addEventListener('click', clearDtcs);
    $('btn-readiness').addEventListener('click', readReadiness);
    $('btn-read-all-dtcs').addEventListener('click', readAllDtcs);
    $('btn-mode06').addEventListener('click', readMode06);
    $('btn-vehicle-info').addEventListener('click', readVehicleInfo);
    $('btn-read-modules').addEventListener('click', readModules);
    $('btn-scan-modules').addEventListener('click', scanModules);
    $('btn-0100-arm').addEventListener('click', function () {
      if (!state.connected) { alert('Conéctate primero (BLE o modo demo).'); return; }
      window.TELEM.timerArm();
      window.TELEM.timerRender($('t0100-value'), $('t0100-state'), $('t0100-best'), Date.now());
      showView('telemetria');
    });
    $('btn-sync').addEventListener('click', syncPending);
    $('btn-inject-fault').addEventListener('click', function () {
      if (state.demo) { state.demo.injectFault(); log('Falla simulada: P0300 + P0171. Lee los códigos para verlos.'); alert('Falla simulada (P0300 + P0171). Pulsa “Leer códigos”.'); }
    });
    $('btn-clear-fault').addEventListener('click', function () {
      if (state.demo) { state.demo.clearFault(); log('Falla simulada quitada.'); }
    });

    if (!bleSupported()) {
      $('ble-warning').classList.remove('hidden');
    }
    markSyncState();
    renderDash(); renderDtcs();

    // ---------- Verificación automática al activar Kara en vivo ----------
  // Equivalente a un escaneo completo: todos los PID soportados, DTC
  // 03/07/0A, freeze frame (02), readiness (0101), Modo 06, VIN (0902)
  // y sondeo de módulos. Al final manda UN snapshot a Supabase
  // (extra.snapshot=true y extra.verification con todo) y reanuda el ciclo.
  function setVerificationStatus(text) {
    var box = $('verification-status');
    if (box) { box.textContent = text; box.classList.remove('hidden'); }
  }

  function verificationSummary(v) {
    return {
      pids_read: Object.keys(v.pids || {}).length,
      pids_supported: (v.supported_pids || []).length,
      dtcs_stored: ((v.dtcs || {}).stored || []).length,
      dtcs_pending: ((v.dtcs || {}).pending || []).length,
      dtcs_permanent: ((v.dtcs || {}).permanent || []).length,
      freeze_dtc: v.freeze_frame ? v.freeze_frame.dtc : null,
      freeze_pids: v.freeze_frame ? Object.keys(v.freeze_frame.pids || {}).length : 0,
      readiness_monitors: v.readiness && v.readiness.monitors ? v.readiness.monitors.length : 0,
      mode06_tests: Array.isArray(v.mode06) ? v.mode06.length : 0,
      vin: v.vehicle_info ? (v.vehicle_info.vin || null) : null,
      modules_found: Array.isArray(v.modules) ? v.modules.filter(function (m) { return m && m.status === 'responde'; }).length : 0,
      modules_probed: Array.isArray(v.modules) ? v.modules.length : 0,
      errors: (v.errors || []).length
    };
  }

  async function runAutoVerification() {
    if (state.verifying || !state.connected) return;
    var src = source();
    if (!src) return;
    state.verifying = true;
    var wasPolling = state.polling;
    stopPolling();
    var started = Date.now();
    var v = {
      kind: 'verificacion', at: new Date(started).toISOString(),
      mode: state.mode, protocol: state.protocol || null,
      supported_pids: [], pids: {}, dtcs: null, freeze_frame: null,
      readiness: null, mode06: null, vehicle_info: null, modules: null,
      errors: []
    };
    function alive() { var t = $('live-toggle'); return state.connected && t && t.checked; }
    async function step(label, fn) {
      if (!alive()) return;
      setVerificationStatus('Verificación automática: ' + label + '…');
      try { await fn(); } catch (e) { v.errors.push(label + ': ' + (e && e.message ? e.message : e)); }
    }
    try {
      await step('descubriendo PID soportados', async function () {
        if (!state.supportedPids || !state.supportedPids.length) await discoverPids();
        v.supported_pids = (state.supportedPids || []).slice();
      });
      await step('leyendo todos los PID', async function () {
        var list = v.supported_pids.length ? v.supported_pids : OBD.KEY_PIDS.concat(OBD.SLOW_PIDS);
        for (var i = 0; i < list.length; i++) {
          if (!alive()) return;
          var pid = list[i];
          if (parseInt(pid, 16) % 32 === 0) continue; // PID mapa de bits, no es un valor
          try {
            var value = await src.readPid(pid);
            if (value !== null && value !== undefined) { state.data[pid] = value; v.pids[pid] = value; }
          } catch (e) { /* PID sin respuesta: sigue con el resto */ }
        }
        renderDash();
      });
      await step('leyendo DTC 03/07/0A', async function () {
        state.dtcs = { stored: [], pending: [], permanent: [] };
        await readAllDtcs();
        v.dtcs = {
          stored: (state.dtcs.stored || []).slice(),
          pending: (state.dtcs.pending || []).slice(),
          permanent: (state.dtcs.permanent || []).slice()
        };
      });
      await step('leyendo freeze frame', async function () {
        var list = (v.supported_pids.length ? v.supported_pids : Object.keys(v.pids))
          .filter(function (pid) { return pid !== '01' && parseInt(pid, 16) % 32 !== 0; });
        state.freezeFrame = await src.readFreezeFrame(list);
        state.freezeDtc = state.freezeFrame ? state.freezeFrame.dtc : null;
        v.freeze_frame = state.freezeFrame;
        renderDtcs();
      });
      await step('leyendo readiness', async function () {
        state.readiness = null; await readReadiness(); v.readiness = state.readiness;
      });
      await step('leyendo Modo 06', async function () {
        state.mode06 = null; await readMode06(); v.mode06 = state.mode06;
      });
      await step('leyendo VIN e info del vehículo', async function () {
        state.vehicleInfo = null; await readVehicleInfo(); v.vehicle_info = state.vehicleInfo;
      });
      await step('sondeando módulos', async function () {
        state.modules = null; await scanModules(); v.modules = state.modules;
      });
      if (!alive()) {
        setVerificationStatus('Verificación automática cancelada (Kara en vivo desactivado o desconectado).');
        return;
      }
      v.duration_ms = Date.now() - started;
      v.summary = verificationSummary(v);
      state.verification = v;
      state.verificationSnapshotPending = true;
      window.LIVE.sendSnapshot();
      setVerificationStatus('Verificación automática enviada a Kara · ' + v.summary.pids_read + ' PID · ' +
        (v.summary.dtcs_stored + v.summary.dtcs_pending + v.summary.dtcs_permanent) + ' DTC · ' +
        v.summary.modules_found + '/' + v.summary.modules_probed + ' módulos' +
        (v.summary.errors ? ' · ' + v.summary.errors + ' paso(s) con error' : '') + '.');
      log('Verificación automática: snapshot enviado a Supabase (' + v.summary.pids_read + ' PID, freeze ' +
        (v.summary.freeze_dtc || 'sin DTC') + ', VIN ' + (v.summary.vin || '—') + ').');
    } finally {
      state.verifying = false;
      if (wasPolling && state.connected) startPolling();
    }
  }

  // Kara en vivo: la app envía al completar cada ciclo de sondeo (tope 0.5 s, con poll_ms).
    window.LIVE.configure({
      getSnapshot: function () {
        var snapshot = !!state.verificationSnapshotPending;
        state.verificationSnapshotPending = false;
        return {
          connected: state.connected,
          sessionId: state.session ? state.session.id : null,
          vehicle: state.vehicle,
          vin: state.vin,
          data: state.data,
          dtcs: state.dtcs,
        pollMs: state.lastPollMs,
          modules: state.modules || null,
          extra: {
            mode: state.mode,
            protocol: state.protocol || null,
            supported_pids: state.supportedPids || [],
            pid_queue: state.pidQueue || [],
            verifying: !!state.verifying,
            snapshot: snapshot,
            verification: snapshot ? state.verification : (state.verification ? { kind: 'verificacion', at: state.verification.at, summary: state.verification.summary } : null)
          }
        };
      },
      onStatus: function (status, detail) {
        var box = $('live-status');
        var dot = $('live-dot');
        var map = {
          off: ['notice info', 'Vivo apagado.'],
          live: ['notice ok', 'Kara está viendo en vivo.'],
          pending: ['notice warn', 'Vivo en espera.'],
          unavailable: ['notice error', 'Vivo no disponible.']
        };
        var m = map[status] || map.off;
        box.className = m[0];
        box.textContent = (status === 'live' ? '● ' : '') + (detail || m[1]);
        if (dot) dot.classList.toggle('on', status === 'live');
        var last = window.LIVE._state.lastSentAt;
        $('live-last').textContent = last ? new Date(last).toLocaleTimeString('es-MX') : '—';
        $('live-pending').textContent = String(window.LIVE.queueLen());
      }
    });
    $('live-toggle').addEventListener('change', function (e) {
      if (e.target.checked && !state.connected) {
        alert('Conéctate primero (BLE o modo demo) para transmitir en vivo.');
        e.target.checked = false;
        return;
      }
      window.LIVE.setEnabled(e.target.checked);
      if (e.target.checked) runAutoVerification();
    });

    // Instalación PWA.
    var deferredPrompt = null;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault(); deferredPrompt = e;
      $('install-btn').classList.remove('hidden');
    });
    $('install-btn').addEventListener('click', function () {
      if (deferredPrompt) deferredPrompt.prompt();
      else $('install-hint').classList.remove('hidden');
    });

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function (e) { console.warn('SW no registrado', e); });
      });
    }

    // ?demo=1 — arranca el modo demo (útil para probar y para Kevin).
    var params = new URLSearchParams(location.search);
    if (params.get('demo') === '1') startDemo();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
