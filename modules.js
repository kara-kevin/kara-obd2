// Kara · OBD2 — escaneo de módulos (ECUs).
// Dice qué módulos responden con el adaptador genérico ELM327.
// Solo sondas de LECTURA: se pide la sesión de diagnóstico por defecto
// (UDS 0x10 0x01), que no cambia el estado de ningún módulo. No se abre
// ninguna sesión extendida, no se borra nada y no se escribe nada.
//
// Lo que el OBD2 genérico sí puede alcanzar (ISO 15765-4): el grupo de
// ECUs legisladas, IDs físicos 0x7E0–0x7E7 (respuesta = ID + 0x08).
// 0x7E0 es el motor y 0x7E1 la transmisión; del 0x7E2 al 0x7E7 el fabricante
// decide qué ECU es (híbrido, ABS, etc.). ABS, bolsas de aire y carrocería
// NO tienen un ID universal: cada marca usa el suyo (en Jeep, por ejemplo,
// el ABS es 0x747, la bolsa 0x744 y la carrocería 0x620) y muchas veces van
// detrás de un gateway. Por eso esos tres no se sondean: la app dice
// directamente que requieren la app de la marca. "No responde" nunca
// significa que el módulo no exista, solo que el escáner genérico no llega.
(function (global) {
  'use strict';

  var OBD = global.OBD;

  // Grupo legislado OBD (ISO 15765-4). tx = ID al que se le habla,
  // rx = ID del que se espera respuesta.
  var CAN_MODULES = [
    { id: 'ecm', name: 'Motor (ECM)', tx: '7E0', rx: '7E8' },
    { id: 'tcm', name: 'Transmisión (TCM)', tx: '7E1', rx: '7E9' },
    { id: 'obd3', name: 'ECU OBD #3', tx: '7E2', rx: '7EA' },
    { id: 'obd4', name: 'ECU OBD #4', tx: '7E3', rx: '7EB' },
    { id: 'obd5', name: 'ECU OBD #5', tx: '7E4', rx: '7EC' },
    { id: 'obd6', name: 'ECU OBD #6', tx: '7E5', rx: '7ED' },
    { id: 'obd7', name: 'ECU OBD #7', tx: '7E6', rx: '7EE' },
    { id: 'obd8', name: 'ECU OBD #8', tx: '7E7', rx: '7EF' }
  ];

  // Módulos que el OBD2 genérico no puede sondear (ID propio de cada marca).
  var BRAND_MODULES = [
    { id: 'abs', name: 'ABS' },
    { id: 'srs', name: 'Bolsas de aire (SRS)' },
    { id: 'bcm', name: 'Carrocería (BCM)' }
  ];

  function brandApp(vehicleId) {
    if (vehicleId === 'ram2500') return 'AlfaOBD';
    if (vehicleId === 'saveiro2020') return 'OBDeleven';
    return 'la app de la marca';
  }

  function brandNote(vehicleId) {
    if (vehicleId === 'ram2500') {
      return 'En la Ram estos módulos van por el bus CCD de Chrysler y requieren AlfaOBD (con adaptador compatible).';
    }
    if (vehicleId === 'saveiro2020') {
      return 'En la Saveiro estos módulos usan UDS de VW por CAN y requieren OBDeleven, Carista u ODIS.';
    }
    return 'Estos módulos usan el protocolo propio de cada marca y requieren su app de diagnóstico.';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function hasNoData(raw) {
    return /NO\s*DATA|UNABLE TO CONNECT|NO DATA|\?/.test(String(raw || ''));
  }

  // Clasifica la respuesta cruda a una sonda UDS 0x10 0x01.
  // Devuelve { status: 'responde' | 'no-responde', detail }.
  // 0x50 0x01 = sesión aceptada; 0x7F = el módulo está pero no permitió
  // la sesión (también es una respuesta: el módulo existe y contesta).
  function parseProbeResponse(raw) {
    if (hasNoData(raw)) return { status: 'no-responde', detail: 'Sin respuesta (NO DATA)' };
    var bytes = OBD.hexBytes(raw);
    if (!bytes.length) return { status: 'no-responde', detail: 'Sin respuesta' };
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x01) {
        return { status: 'responde', detail: 'Sesión de diagnóstico aceptada' };
      }
      if (bytes[i] === 0x7F && bytes[i + 1] === 0x10) {
        return { status: 'responde', detail: 'El módulo está, pero no permitió la sesión' };
      }
    }
    return { status: 'responde', detail: 'Respondió con datos no estándar' };
  }

  // Clasifica la respuesta a la sonda OBD modo 01 PID 00 (solo VPW):
  // "41 00 ..." = el motor contesta por OBD.
  function parseObdProbe(raw) {
    if (hasNoData(raw)) return false;
    var bytes = OBD.hexBytes(raw);
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x41 && bytes[i + 1] === 0x00) return true;
    }
    return false;
  }

  // Sondea un módulo CAN por su ID físico. Solo lectura.
  async function probeOne(elm, mod, timeoutMs) {
    var t0 = Date.now();
    try {
      await elm.send('ATSH' + mod.tx);
      await elm.send('ATCRA' + mod.rx);
      var raw = await elm.send('1001', timeoutMs || 1200);
      var r = parseProbeResponse(raw);
      return {
        id: mod.id, name: mod.name, tx: mod.tx, rx: mod.rx,
        status: r.status, detail: r.detail, ms: Date.now() - t0
      };
    } catch (e) {
      return {
        id: mod.id, name: mod.name, tx: mod.tx, rx: mod.rx,
        status: 'no-responde', detail: 'Sin respuesta (tiempo agotado)', ms: Date.now() - t0
      };
    }
  }

  // Escaneo completo con el adaptador real. Quien llama debe pausar el
  // sondeo antes y restaurar el ELM327 con elm.init() después, porque los
  // encabezados quedan cambiados (igual que en la pestaña Codificación).
  // onProgress(done, total, mod) es opcional, para mostrar el avance.
  async function probeAll(elm, protocol, vehicleId, onProgress) {
    var results = [];
    var isVpw = /VPW|J1850/i.test(protocol || '');
    var i;

    if (isVpw) {
      // J1850 VPW: el puerto OBD2 solo habla con el motor. La transmisión,
      // ABS, bolsas y carrocería van por el bus CCD de Chrysler.
      var ecmOk = false;
      try {
        var raw = await elm.send('0100', 3000);
        ecmOk = parseObdProbe(raw);
      } catch (e) { ecmOk = false; }
      results.push({
        id: 'ecm', name: 'Motor (ECM)', status: ecmOk ? 'responde' : 'no-responde',
        detail: ecmOk ? 'Contesta por OBD (modo 01)' : 'Sin respuesta por OBD',
        protocolNote: 'J1850 VPW'
      });
      var vpwNote = 'En J1850 VPW el puerto OBD2 solo habla con el motor. Este módulo va por el bus CCD de Chrysler y requiere AlfaOBD.';
      [{ id: 'tcm', name: 'Transmisión (TCM)' }].forEach(function (m) {
        results.push({ id: m.id, name: m.name, status: 'no-aplica', detail: vpwNote });
      });
      BRAND_MODULES.forEach(function (m) {
        results.push({ id: m.id, name: m.name, status: 'no-aplica', detail: vpwNote });
      });
      return results;
    }

    // CAN: sondear el grupo legislado 0x7E0–0x7E7, uno por uno.
    for (i = 0; i < CAN_MODULES.length; i++) {
      var mod = CAN_MODULES[i];
      if (onProgress) onProgress(i + 1, CAN_MODULES.length + BRAND_MODULES.length, mod);
      var r;
      try {
        r = await probeOne(elm, mod, 1200);
      } catch (e) {
        r = { id: mod.id, name: mod.name, tx: mod.tx, rx: mod.rx, status: 'no-responde', detail: 'Error del adaptador', ms: 0 };
      }
      if (r.id === 'ecm' || r.id === 'tcm') {
        r.detail = r.status === 'responde'
          ? r.detail + ' · ID 0x' + mod.tx
          : 'Sin respuesta en el ID 0x' + mod.tx;
      } else if (r.status === 'responde') {
        r.detail = 'Respondió en el ID 0x' + mod.tx + ' (el fabricante decide qué ECU es: puede ser ABS, híbrido, etc.)';
      } else {
        r.detail = 'Sin respuesta en el ID 0x' + mod.tx;
      }
      results.push(r);
    }
    BRAND_MODULES.forEach(function (m, idx) {
      if (onProgress) onProgress(CAN_MODULES.length + idx + 1, CAN_MODULES.length + BRAND_MODULES.length, m);
      results.push({ id: m.id, name: m.name, status: 'no-aplica', detail: brandNote(vehicleId) });
    });
    return results;
  }

  // Mapa simulado por vehículo (DEMO). Nunca son módulos reales.
  function demoMap(vehicleId) {
    var rows = [];
    CAN_MODULES.forEach(function (mod, idx) {
      if (mod.id === 'ecm') {
        rows.push({ id: mod.id, name: mod.name, tx: mod.tx, rx: mod.rx, status: 'responde', ms: 180, detail: 'Sesión de diagnóstico aceptada · ID 0x' + mod.tx });
      } else if (mod.id === 'tcm') {
        rows.push({
          id: mod.id, name: mod.name, tx: mod.tx, rx: mod.rx, status: 'responde', ms: 240,
          detail: vehicleId === 'ram2500'
            ? 'Sesión aceptada · ID 0x7E1 · En la Ram la transmisión la maneja el mismo módulo del motor (PCM)'
            : 'Sesión de diagnóstico aceptada · ID 0x' + mod.tx
        });
      } else {
        rows.push({ id: mod.id, name: mod.name, tx: mod.tx, rx: mod.rx, status: 'no-responde', ms: 0, detail: 'Sin respuesta en el ID 0x' + mod.tx });
      }
    });
    BRAND_MODULES.forEach(function (m) {
      rows.push({ id: m.id, name: m.name, status: 'no-aplica', detail: brandNote(vehicleId) });
    });
    return rows;
  }

  // Escaneo simulado: devuelve el mapa del vehículo con pausas cortas para
  // que se vea el avance. delayMs es 0 en las pruebas.
  async function scanDemo(vehicleId, onProgress, delayMs) {
    var rows = demoMap(vehicleId);
    var total = rows.length;
    for (var i = 0; i < total; i++) {
      if (onProgress) onProgress(i + 1, total, rows[i]);
      if (delayMs) await new Promise(function (r) { setTimeout(r, delayMs); });
    }
    return rows;
  }

  function badgeFor(status) {
    if (status === 'responde') return '<span class="badge ok">Responde</span>';
    if (status === 'no-responde') return '<span class="badge warn">No responde</span>';
    return '<span class="badge">No se puede sondear</span>';
  }

  // results: filas de probeAll/scanDemo. meta: { vehicleLabel, protocol, demo }.
  function renderResults(results, meta) {
    meta = meta || {};
    var html = '';
    if (meta.demo) {
      html += '<p><span class="badge demo">DEMO</span> <span class="muted small">Mapa simulado, no son módulos reales.</span></p>';
    }
    if (meta.vehicleLabel || meta.protocol) {
      html += '<p class="muted small">' +
        (meta.vehicleLabel ? 'Vehículo: ' + esc(meta.vehicleLabel) : '') +
        (meta.vehicleLabel && meta.protocol ? ' · ' : '') +
        (meta.protocol ? 'Protocolo: ' + esc(meta.protocol) : '') + '</p>';
    }
    var nOk = results.filter(function (r) { return r.status === 'responde'; }).length;
    results.forEach(function (r) {
      html += '<div class="monitor-row"><span class="m-name">' + esc(r.name) +
        '<br><span class="muted small">' + esc(r.detail || '') +
        (r.status === 'responde' && r.ms ? ' · ' + r.ms + ' ms' : '') + '</span></span>' +
        badgeFor(r.status) + '</div>';
    });
    html += '<p class="muted small">' + nOk + ' de ' + results.length +
      ' módulos responden con el adaptador genérico. «No responde» no significa que el módulo no exista: solo que el escáner genérico no llega a él por este puerto. ABS, bolsas de aire y carrocería usan IDs y protocolos propios de cada marca' +
      (meta.vehicleLabel ? ' (en este vehículo: ' + esc(brandApp(meta.vehicleId || '')) + ')' : '') +
      '.</p>';
    return html;
  }

  global.MODULES = {
    CAN_MODULES: CAN_MODULES,
    BRAND_MODULES: BRAND_MODULES,
    brandApp: brandApp,
    brandNote: brandNote,
    parseProbeResponse: parseProbeResponse,
    parseObdProbe: parseObdProbe,
    probeOne: probeOne,
    probeAll: probeAll,
    demoMap: demoMap,
    scanDemo: scanDemo,
    renderResults: renderResults
  };
})(typeof window !== 'undefined' ? window : globalThis);
