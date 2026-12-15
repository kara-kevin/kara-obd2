// Kara · OBD2 — codificación de módulos (V1: SOLO LECTURA).
// La codificación completa es específica de cada marca y módulo (VW: long
// coding por UDS en CAN; Chrysler: rutinas propietarias). Escribir un valor
// equivocado puede dejar un módulo sin funcionar, así que en V1 la app solo
// LEE información: Modo 09 (VIN/CALID/CVN) y, en CAN, intentos de lectura
// UDS de datos de identificación (DID F187/F190). No hay ninguna escritura:
// el botón de escribir está desactivado y no existe código que escriba.
// En modo demo se muestran datos de EJEMPLO, siempre con la etiqueta DEMO.
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Datos de EJEMPLO para el modo demo. No son de ningún módulo real.
  var SAMPLE = {
    module: 'Unidad de control del motor — ejemplo estilo VW (DEMO)',
    longCoding: '01 08 00 03 04 08 00 00 00 00 00 00 00 00',
    channels: [
      { id: '03', name: 'Luces diurnas (DRL)', value: 'Activadas' },
      { id: '09', name: 'Cierre automático a 15 km/h', value: 'Activado' },
      { id: '17', name: 'Barrido de agujas al arrancar', value: 'Desactivado' }
    ]
  };

  function renderSample() {
    var html = '<p><span class="badge demo">DEMO</span> <span class="muted small">Datos de ejemplo, no son de ningún módulo real.</span></p>';
    html += '<dl class="kv"><dt>Módulo</dt><dd>' + esc(SAMPLE.module) + '</dd></dl>';
    html += '<p class="muted small">Codificación larga (long coding):</p><p class="mono">' + esc(SAMPLE.longCoding) + '</p>';
    html += '<p class="muted small">Canales de adaptación (ejemplo):</p>';
    SAMPLE.channels.forEach(function (ch) {
      html += '<div class="monitor-row"><span class="m-name">Canal ' + esc(ch.id) + ' — ' + esc(ch.name) + '</span><span>' + esc(ch.value) + ' <span class="badge">Solo lectura</span></span></div>';
    });
    return html;
  }

  function renderModules(info) {
    if (!info) return '<p class="notice error">No se pudo leer la información de los módulos.</p>';
    var html = '<dl class="kv">';
    html += '<dt>ECU motor</dt><dd>' + esc(info.protocol || 'protocolo detectado') + '</dd>';
    html += '<dt>VIN</dt><dd>' + esc(info.vin || 'no disponible') + '</dd>';
    html += '<dt>CALID</dt><dd>' + (info.calIds && info.calIds.length ? esc(info.calIds.join(', ')) : 'no disponible') + '</dd>';
    html += '<dt>CVN</dt><dd>' + (info.cvn && info.cvn.length ? esc(info.cvn.join(', ')) : 'no disponible') + '</dd>';
    if (info.uds) {
      html += '<dt>N.º de parte (UDS)</dt><dd>' + esc(info.uds.partNumber || 'sin respuesta') + '</dd>';
      html += '<dt>Serie (UDS)</dt><dd>' + esc(info.uds.serial || 'sin respuesta') + '</dd>';
    } else if (info.udsAttempted) {
      html += '<dt>UDS</dt><dd>El módulo no respondió a las lecturas UDS de identificación.</dd>';
    } else {
      html += '<dt>UDS</dt><dd>No aplica en este protocolo (las lecturas UDS directas son para CAN).</dd>';
    }
    html += '<dt>Acceso de seguridad</dt><dd>No solicitado — V1 solo lectura, no se escribe nada.</dd>';
    html += '</dl>';
    return html;
  }

  // Intento de lectura UDS de identificación (solo CAN). Devuelve
  // { partNumber, serial } o null si el módulo no responde. Requiere que la
  // lectura se haga con el sondeo en pausa; quien llama restaura el ELM327
  // (elm.init()) después, porque los encabezados quedan cambiados.
  async function readUdsIds(elm) {
    try {
      await elm.send('ATSH7E0');   // hablarle solo al módulo del motor
      await elm.send('ATCRA7E8');   // escuchar solo sus respuestas
      await elm.send('ATH1');       // encabezados para ver el servicio
      var out = { partNumber: null, serial: null };
      try {
        var rawPart = await elm.send('22F187', 4000);
        out.partNumber = parseUdsAscii(rawPart, '62', 'F187');
      } catch (e) {}
      try {
        var rawSer = await elm.send('22F18C', 4000);
        out.serial = parseUdsAscii(rawSer, '62', 'F18C');
      } catch (e) {}
      if (!out.partNumber && !out.serial) return null;
      return out;
    } catch (e) {
      return null;
    }
  }

  // Extrae el texto ASCII de una respuesta UDS "62 F1 87 ...".
  function parseUdsAscii(raw, serviceHex, didHex) {
    if (!raw) return null;
    var OBD = global.OBD;
    var bytes = OBD.hexBytes(raw);
    var svc = parseInt(serviceHex, 16);
    var didHi = parseInt(String(didHex).slice(0, 2), 16);
    var didLo = parseInt(String(didHex).slice(2, 4), 16);
    for (var i = 0; i + 2 < bytes.length; i++) {
      if (bytes[i] === svc && bytes[i + 1] === didHi && bytes[i + 2] === didLo) {
        var chars = [];
        for (var k = i + 3; k < bytes.length; k++) {
          if (bytes[k] >= 0x20 && bytes[k] <= 0x7E) chars.push(String.fromCharCode(bytes[k]));
        }
        var s = chars.join('').trim();
        return s.length ? s : null;
      }
    }
    return null;
  }

  global.CODING = {
    SAMPLE: SAMPLE,
    renderSample: renderSample,
    renderModules: renderModules,
    readUdsIds: readUdsIds,
    parseUdsAscii: parseUdsAscii
  };
})(typeof window !== 'undefined' ? window : globalThis);
