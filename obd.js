// OBD2 Escáner — capa de protocolo ELM327 (sin dependencias del DOM).
// Funciona igual para BLE real y para el simulador de demo.
// Respuestas ELM327: se envía "010C\r", responde "41 0C 1A 2B\r\r>".

(function (global) {
  'use strict';

  // Tabla de PIDs modo 01 usados por el tablero.
  // parse: recibe los bytes de datos (después de "41 <PID>") y devuelve el valor.
  var PIDS = {
    '04': { label: 'Carga del motor', unit: '%',  bytes: 1, parse: function (b) { return b[0] * 100 / 255; } },
    '05': { label: 'Temp. refrigerante', unit: '°C', bytes: 1, parse: function (b) { return b[0] - 40; } },
    '06': { label: 'Ajuste corto B1', unit: '%',  bytes: 1, parse: function (b) { return (b[0] - 128) * 100 / 128; } },
    '07': { label: 'Ajuste largo B1', unit: '%',  bytes: 1, parse: function (b) { return (b[0] - 128) * 100 / 128; } },
    '0B': { label: 'Presión múltiple', unit: 'kPa', bytes: 1, parse: function (b) { return b[0]; } },
    '0C': { label: 'RPM', unit: 'rpm', bytes: 2, parse: function (b) { return (b[0] * 256 + b[1]) / 4; } },
    '0D': { label: 'Velocidad', unit: 'km/h', bytes: 1, parse: function (b) { return b[0]; } },
    '0E': { label: 'Avance encendido', unit: '°', bytes: 1, parse: function (b) { return b[0] / 2 - 64; } },
    '0F': { label: 'Temp. aire admisión', unit: '°C', bytes: 1, parse: function (b) { return b[0] - 40; } },
    '10': { label: 'Flujo de aire (MAF)', unit: 'g/s', bytes: 2, parse: function (b) { return (b[0] * 256 + b[1]) / 100; } },
    '11': { label: 'Acelerador', unit: '%',  bytes: 1, parse: function (b) { return b[0] * 100 / 255; } },
    '14': { label: 'Sensor O2 B1S1', unit: 'V',  bytes: 2, parse: function (b) { return b[0] * 0.005; } },
    '2F': { label: 'Nivel de combustible', unit: '%', bytes: 1, parse: function (b) { return b[0] * 100 / 255; } },
    '42': { label: 'Voltaje módulo', unit: 'V',  bytes: 2, parse: function (b) { return (b[0] * 256 + b[1]) / 1000; } }
  };

  // PIDs rápidos (cada ciclo) y lentos (uno por ciclo, rotando).
  // v8: PID clave en cada ciclo del sondeo continuo (sin pausa entre ciclos).
  var KEY_PIDS = ['0C', '11', '0B', '14', '15', '06', '07', '05', '0D'];
  var FAST_PIDS = KEY_PIDS.slice();
  var SLOW_PIDS = ['0F', '04', '2F', '42', '10', '0E'];

/* PID modo 01 adicionales: se descubren con discoverSupportedPids() y se
   leen en rotación; los que no están en la tabla se guardan como entero crudo. */
(function () {
  function def(pid, label, unit, bytes, parse) {
    if (!PIDS[pid]) PIDS[pid] = { label: label, unit: unit, bytes: bytes, parse: parse };
  }
  function pct(b) { return b[0] * 100 / 255; }
  function trim(b) { return (b[0] - 128) * 100 / 128; }
  function temp(b) { return b[0] - 40; }
  function u16(b) { return b[0] * 256 + b[1]; }
  function o2v(b) { return b[0] * 0.005; }
  /* Sensores O2 de banda angosta B1S2..B2S4 (14 = B1S1 ya está en la tabla). */
  ['15', '16', '17', '18', '19', '1A', '1B'].forEach(function (pid, i) {
    def(pid, 'Sensor O2 B' + (i < 3 ? 1 : 2) + 'S' + (i < 3 ? i + 2 : i - 2), 'V', 2, o2v);
  });
  /* Sensores O2 de banda ancha: lambda = (A*256+B)/32768. */
  ['24', '25', '26', '27', '28', '29', '2A', '2B', '34', '35', '36', '37', '38', '39', '3A', '3B'].forEach(function (pid) {
    def(pid, 'Sensor O2 banda ancha ' + pid, 'lambda', 4, function (b) { return u16(b) / 32768; });
  });
  def('03', 'Estado sistema combustible', '', 2, u16);
  def('08', 'Ajuste corto B2', '%', 1, trim);
  def('09', 'Ajuste largo B2', '%', 1, trim);
  def('0A', 'Presión combustible', 'kPa', 1, function (b) { return b[0] * 3; });
  def('13', 'Sensores O2 presentes', '', 1, function (b) { return b[0]; });
  def('1C', 'Estándar OBD', '', 1, function (b) { return b[0]; });
  def('1F', 'Tiempo desde arranque', 's', 2, u16);
  def('21', 'Distancia con MIL encendido', 'km', 2, u16);
  def('22', 'Presión riel (rel. vacío)', 'kPa', 2, function (b) { return u16(b) * 0.079; });
  def('23', 'Presión riel (manométrica)', 'kPa', 2, function (b) { return u16(b) * 10; });
  def('2C', 'EGR comandado', '%', 1, pct);
  def('2D', 'Error EGR', '%', 1, trim);
  def('2E', 'Purga EVAP comandada', '%', 1, pct);
  def('30', 'Calentamientos desde borrado', '', 1, function (b) { return b[0]; });
  def('31', 'Distancia desde borrado DTC', 'km', 2, u16);
  def('33', 'Presión barométrica', 'kPa', 1, function (b) { return b[0]; });
  def('3C', 'Temp. catalizador B1S1', '°C', 2, function (b) { return u16(b) / 10 - 40; });
  def('3D', 'Temp. catalizador B2S1', '°C', 2, function (b) { return u16(b) / 10 - 40; });
  def('3E', 'Temp. catalizador B1S2', '°C', 2, function (b) { return u16(b) / 10 - 40; });
  def('3F', 'Temp. catalizador B2S2', '°C', 2, function (b) { return u16(b) / 10 - 40; });
  def('43', 'Carga absoluta', '%', 2, function (b) { return u16(b) * 100 / 255; });
  def('44', 'Relación equiv. comandada', 'lambda', 2, function (b) { return u16(b) / 32768; });
  def('45', 'Posición relativa acelerador', '%', 1, pct);
  def('46', 'Temp. ambiente', '°C', 1, temp);
  def('47', 'Posición acelerador B', '%', 1, pct);
  def('48', 'Posición acelerador C', '%', 1, pct);
  def('49', 'Posición pedal D', '%', 1, pct);
  def('4A', 'Posición pedal E', '%', 1, pct);
  def('4B', 'Posición pedal F', '%', 1, pct);
  def('4C', 'Actuador acelerador comandado', '%', 1, pct);
  def('4D', 'Tiempo con MIL encendido', 'min', 2, u16);
  def('4E', 'Tiempo desde borrado DTC', 'min', 2, u16);
  def('51', 'Tipo de combustible', '', 1, function (b) { return b[0]; });
  def('52', 'Etanol', '%', 1, pct);
  def('5A', 'Posición relativa pedal', '%', 1, pct);
  def('5B', 'Batería híbrida restante', '%', 1, pct);
  def('5C', 'Temp. aceite motor', '°C', 1, temp);
  def('5E', 'Consumo combustible', 'L/h', 2, function (b) { return u16(b) / 20; });
  def('61', 'Par demandado conductor', '%', 1, function (b) { return b[0] - 125; });
  def('62', 'Par real motor', '%', 1, function (b) { return b[0] - 125; });
  def('63', 'Par de referencia motor', 'Nm', 2, u16);
})();

  // Extrae los bytes hex de una respuesta cruda del ELM327. Acepta con espacios ("41 0C 1A 2B") y sin espacios ("410C1A2B"): cada token se parte en pares hex.
  function hexBytes(raw) {
    if (!raw) return [];
    var cleaned = String(raw)
      .replace(/SEARCHING\.\.\./gi, ' ')
      .replace(/[^0-9A-Fa-f]/g, ' ');
    return cleaned.split(/\s+/).reduce(function (acc, t) { for (var i = 0; i + 1 < t.length; i += 2) acc.push(t.substr(i, 2)); return acc; }, [])
      .map(function (t) { return parseInt(t, 16); });
  }

  function hasNoData(raw) {
    return /NO\s*DATA|UNABLE TO CONNECT|NO DATA|\?/.test(String(raw || ''));
  }

  // Parsea la respuesta de un PID modo 01. Devuelve número o null.
  /* PID soportados según la máscara de bits de 0100/0120/0140/...:
   4 bytes, bit más significativo primero = base+1 .. base+32. */
function parseSupportedPids(basePid, raw) {
  var base = parseInt(basePid, 16);
  if (hasNoData(raw)) return [];
  var bytes = hexBytes(raw);
  for (var i = 0; i + 6 <= bytes.length; i++) {
    if (bytes[i] === 0x41 && bytes[i + 1] === base) {
      var out = [];
      for (var bit = 0; bit < 32; bit++) {
        if (bytes[i + 2 + Math.floor(bit / 8)] & (0x80 >> (bit % 8))) {
          var pid = (base + bit + 1).toString(16).toUpperCase();
          out.push(pid.length < 2 ? '0' + pid : pid);
        }
      }
      return out;
    }
  }
  return [];
}

/* PID sin definición en la tabla: entero crudo de sus bytes de datos. */
function parsePidRaw(pid, raw) {
  pid = String(pid).toUpperCase();
  if (hasNoData(raw)) return null;
  var bytes = hexBytes(raw);
  for (var i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] === 0x41 && bytes[i + 1] === parseInt(pid, 16)) {
      var data = [];
      for (var j = i + 2; j < bytes.length && data.length < 4; j++) {
        if (bytes[j] === 0x41 && bytes[j + 1] === parseInt(pid, 16)) break;
        data.push(bytes[j]);
      }
      if (!data.length) return null;
      var v = 0;
      data.forEach(function (b) { v = v * 256 + b; });
      return v;
    }
  }
  return null;
}

function parsePid(pid, raw) {
    pid = String(pid).toUpperCase();
    var def = PIDS[pid];
    if (!def) return null;
    if (hasNoData(raw)) return null;
    var bytes = hexBytes(raw);
    // Busca el primer marco "41 <PID> ..." (puede haber varios ECUs).
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x41 && bytes[i + 1] === parseInt(pid, 16)) {
        var data = bytes.slice(i + 2, i + 2 + def.bytes);
        if (data.length < def.bytes) return null;
        var v = def.parse(data);
        return (typeof v === 'number' && isFinite(v)) ? v : null;
      }
    }
    return null;
  }

  // Freeze frame (modo 02): respuesta "42 <PID> <frame> <datos...>", frame 00.
// Reusa la tabla de PIDs del modo 01; sin definición, entero crudo.
function parseFreezePid(pid, raw) {
  pid = String(pid).toUpperCase();
  if (hasNoData(raw)) return null;
  var bytes = hexBytes(raw);
  for (var i = 0; i + 2 < bytes.length; i++) {
    if (bytes[i] === 0x42 && bytes[i + 1] === parseInt(pid, 16)) {
      var def = PIDS[pid];
      var data = bytes.slice(i + 3, def ? i + 3 + def.bytes : i + 7);
      if (!data.length || (def && data.length < def.bytes)) return null;
      if (!def) { var v = 0; data.forEach(function (b) { v = v * 256 + b; }); return v; }
      var value = def.parse(data);
      return (typeof value === 'number' && isFinite(value)) ? value : null;
    }
  }
  return null;
}

// Decodifica 2 bytes a código DTC, ej. [0x01,0x03] -> "P0103".
  function decodeDtc(b1, b2) {
    if (b1 === 0x00 && b2 === 0x00) return null;
    var letters = ['P', 'C', 'B', 'U'];
    var letter = letters[(b1 >> 6) & 0x03];
    var hex = '0123456789ABCDEF';
    return letter + ((b1 >> 4) & 0x03) + hex[b1 & 0x0F] + hex[(b2 >> 4) & 0x0F] + hex[b2 & 0x0F];
  }

  // Parsea respuesta de DTCs. mode: '03' (guardados), '07' (pendientes), '0A' (permanentes).
  // Respuesta: "43 <n> XX YY ..." o "47 <n> ..." para modo 07, "4A <n> ..." para 0A.
  function parseDtcs(raw, mode) {
    if (hasNoData(raw)) return [];
    var bytes = hexBytes(raw);
    var head = mode === '07' ? 0x47 : mode === '0A' ? 0x4A : 0x43;
    var out = [];
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] === head) {
        // Después del encabezado viene el conteo de códigos; los pares siguen.
        var j = i + 2; // salta encabezado y conteo
        while (j + 1 < bytes.length && bytes[j] !== 0x43 && bytes[j] !== 0x47 && bytes[j] !== 0x4A && bytes[j] !== 0x41) {
          var code = decodeDtc(bytes[j], bytes[j + 1]);
          if (code) out.push(code);
          j += 2;
        }
        break;
      }
    }
    // Sin duplicados, en orden.
    return out.filter(function (c, idx) { return out.indexOf(c) === idx; });
  }

  // Parsea el estado de readiness (modo 01 PID 01): "41 01 A B C D".
  // A: bit 7 = testigo MIL prendido, bits 0-6 = cantidad de DTCs.
  // B: monitores continuos (bits 0-2 soportados, 4-6 completos).
  // C: monitores no continuos soportados; D: los mismos, completos.
  // Devuelve { mil, dtcCount, monitors: [{id, name, supported, complete}] }.
  var READINESS_MONITORS = [
    { id: 'misfire', name: 'Fallas de encendido', byte: 'B', sup: 0, comp: 4 },
    { id: 'fuel', name: 'Sistema de combustible', byte: 'B', sup: 1, comp: 5 },
    { id: 'comprehensive', name: 'Componentes generales', byte: 'B', sup: 2, comp: 6 },
    { id: 'catalyst', name: 'Catalizador', byte: 'C', sup: 0, comp: 0 },
    { id: 'heated-catalyst', name: 'Catalizador calentado', byte: 'C', sup: 1, comp: 1 },
    { id: 'evap', name: 'EVAP (vapores de gasolina)', byte: 'C', sup: 2, comp: 2 },
    { id: 'secondary-air', name: 'Aire secundario', byte: 'C', sup: 3, comp: 3 },
    { id: 'ac', name: 'Aire acondicionado (refrigerante)', byte: 'C', sup: 4, comp: 4 },
    { id: 'o2', name: 'Sensor de oxígeno', byte: 'C', sup: 5, comp: 5 },
    { id: 'o2-heater', name: 'Calentador del sensor O2', byte: 'C', sup: 6, comp: 6 },
    { id: 'egr', name: 'EGR / VVT', byte: 'C', sup: 7, comp: 7 }
  ];

  function parseReadiness(raw) {
    if (hasNoData(raw)) return null;
    var bytes = hexBytes(raw);
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x41 && bytes[i + 1] === 0x01) {
        var d = bytes.slice(i + 2, i + 6);
        if (d.length < 4) return null;
        var monitors = READINESS_MONITORS.map(function (m) {
          var supByte = m.byte === 'B' ? d[1] : d[2];
          var compByte = m.byte === 'B' ? d[1] : d[3];
          return {
            id: m.id, name: m.name,
            supported: !!(supByte & (1 << m.sup)),
            complete: !!(compByte & (1 << m.comp))
          };
        });
        return { mil: !!(d[0] & 0x80), dtcCount: d[0] & 0x7F, monitors: monitors };
      }
    }
    return null;
  }

  // Etiquetas conocidas para MIDs del Modo 06.
  var MODE06_MID_LABELS = {
    0x01: 'Sensor de oxígeno', 0x02: 'Calentador del sensor O2',
    0x0A: 'EVAP', 0x0B: 'Fallas de encendido', 0x0C: 'Fallas de encendido',
    0x21: 'Catalizador', 0x41: 'EGR', 0x71: 'Filtro de partículas'
  };

  // Parsea resultados del Modo 06: respuesta "46 ..." con grupos de 8 bytes:
  // MID, TID, valor (2), mínimo (2), máximo (2). MID 0x00 = lista de MIDs
  // soportados y se ignora. Devuelve [{mid, tid, label, value, min, max, pass}].
  // La escala exacta depende del TID; se muestran los valores crudos y el
  // pasa/falla contra los límites que reporta el propio módulo.
  function parseMode06(raw) {
    if (hasNoData(raw)) return [];
    var bytes = hexBytes(raw);
    var out = [];
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0x46) {
        var j = i + 1;
        while (j + 7 < bytes.length) {
          var mid = bytes[j], tid = bytes[j + 1];
          if (mid === 0x00) { j += 8; continue; }
          var value = bytes[j + 2] * 256 + bytes[j + 3];
          var min = bytes[j + 4] * 256 + bytes[j + 5];
          var max = bytes[j + 6] * 256 + bytes[j + 7];
          out.push({
            mid: mid, tid: tid,
            label: MODE06_MID_LABELS[mid] || ('Prueba MID $' + ('0' + mid.toString(16)).slice(-2).toUpperCase()),
            value: value, min: min, max: max,
            pass: value >= min && value <= max
          });
          j += 8;
        }
        break;
      }
    }
    return out;
  }

  // Parsea una cadena ASCII del Modo 09 (VIN, CALID). Busca "49 <pid>" y junta
  // los caracteres imprimibles que siguen (salta el byte de conteo si lo hay).
  function parseMode09String(raw, pidHex) {
    if (hasNoData(raw)) return null;
    var bytes = hexBytes(raw);
    var pid = parseInt(pidHex, 16);
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x49 && bytes[i + 1] === pid) {
        var j = i + 2;
        if (bytes[j] === 0x01) j++; // byte de conteo (algunos adaptadores)
        var chars = [];
        for (var k = j; k < bytes.length; k++) {
          if (bytes[k] >= 0x20 && bytes[k] <= 0x7E) chars.push(String.fromCharCode(bytes[k]));
        }
        return chars.join('');
      }
    }
    return null;
  }

  // CALIDs: pueden ser varias (16 caracteres cada una).
  function parseCalIds(raw) {
    var s = parseMode09String(raw, '04');
    if (!s) return [];
    var out = [];
    for (var i = 0; i + 16 <= s.length; i += 16) out.push(s.slice(i, i + 16));
    return out;
  }

  // CVNs: 4 bytes hex por cada CVN. Busca "49 06" y agrupa los bytes que siguen.
  function parseCvn(raw) {
    if (hasNoData(raw)) return [];
    var bytes = hexBytes(raw);
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x49 && bytes[i + 1] === 0x06) {
        var j = i + 2;
        if (bytes[j] === 0x01) j++; // byte de conteo
        var out = [];
        var hex = '0123456789ABCDEF';
        while (j + 3 < bytes.length) {
          var s = '';
          for (var k = 0; k < 4; k++) s += hex[(bytes[j + k] >> 4) & 0x0F] + hex[bytes[j + k] & 0x0F];
          out.push(s);
          j += 4;
        }
        return out;
      }
    }
    return [];
  }

  // Parsea VIN (modo 09 PID 02). Respuesta multi-trama con o sin encabezados.
  function parseVin(raw) {
    if (hasNoData(raw)) return null;
    var bytes = hexBytes(raw);
    for (var i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0x49 && bytes[i + 1] === 0x02) {
        var j = i + 2;
        if (bytes[j] === 0x01) j++; // byte de conteo (algunos adaptadores)
        var chars = [];
        for (var k = j; k < bytes.length && chars.length < 17; k++) {
          if (bytes[k] >= 0x20 && bytes[k] <= 0x7E) chars.push(String.fromCharCode(bytes[k]));
        }
        var vin = chars.join('');
        return vin.length >= 11 ? vin : null;
      }
    }
    return null;
  }

  // Parsea el DTC del freeze frame (modo 02 PID 02): "42 02 XX YY".
  function parseFreezeDtc(raw) {
    if (hasNoData(raw)) return null;
    var bytes = hexBytes(raw);
    for (var i = 0; i + 2 < bytes.length; i++) {
      if (bytes[i] === 0x42 && bytes[i + 1] === 0x02) {
        return decodeDtc(bytes[i + 2], bytes[i + 3]);
      }
    }
    return null;
  }

  // Cola de comandos ELM327: un comando a la vez, respuesta hasta el prompt '>'.
  function Elm327(writeFn) {
    this.writeFn = writeFn; // function(texto) -> Promise; escribe al adaptador
    this.buf = '';
    this.pending = null;
    this.queue = [];
    this.busy = false;
  }

  Elm327.prototype.onData = function (text) {
    this.buf += text;
    var idx;
    while ((idx = this.buf.indexOf('>')) >= 0) {
      var chunk = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      var p = this.pending;
      this.pending = null;
      this.busy = false;
      if (p) { clearTimeout(p.timer); p.resolve(chunk); }
      this._next();
    }
  };

  Elm327.prototype.onError = function (err) {
    if (this.pending) {
      var p = this.pending;
      this.pending = null; this.busy = false; clearTimeout(p.timer);
      p.reject(err);
    }
    this._next();
  };

  Elm327.prototype.send = function (cmd, timeoutMs) {
    var self = this;
    timeoutMs = timeoutMs || 3000;
    return new Promise(function (resolve, reject) {
      self.queue.push({ cmd: cmd, timeoutMs: timeoutMs, resolve: resolve, reject: reject });
      self._next();
    });
  };

  Elm327.prototype._next = function () {
    var self = this;
    if (this.busy || !this.queue.length) return;
    var item = this.queue.shift();
    this.busy = true;
    this.pending = item;
    item.timer = setTimeout(function () {
      if (self.pending === item) {
        self.pending = null; self.busy = false;
        item.reject(new Error('Sin respuesta del adaptador (' + item.cmd + ')'));
        self._next();
      }
    }, item.timeoutMs);
    Promise.resolve()
      .then(function () { return self.writeFn(item.cmd + '\r'); })
      .catch(function (e) {
        if (self.pending === item) {
          clearTimeout(item.timer);
          self.pending = null; self.busy = false;
          item.reject(e);
          self._next();
        }
      });
  };

  // Secuencia de inicio. Devuelve { protocol: "ISO 15765-4 (CAN 11/500)" } o similar.
  Elm327.prototype.init = async function () {
    await this.send('ATZ', 5000);   // reset
    await this.send('ATE0');        // sin eco
    await this.send('ATL0');        // sin saltos de línea
    await this.send('ATS1');        // con espacios
    await this.send('ATH0');        // sin encabezados
    await this.send('ATSP0');       // protocolo automático
    await this.send('0100', 8000);  // detecta protocolo (puede tardar)
    var proto = '';
    try { proto = (await this.send('ATDP')).replace(/[\r\n>]/g, '').trim(); } catch (e) { proto = ''; }
    return { protocol: proto || 'Protocolo detectado (sin nombre)' };
  };

  /* Descubre TODOS los PID modo 01 soportados (0100, 0120, 0140, ...).
     Devuelve arreglo de claves hex ordenado, p. ej. ['04', '05', '0C', '14']. */
  Elm327.prototype.discoverSupportedPids = async function () {
    var bases = ['00', '20', '40', '60', '80', 'A0', 'C0'];
    var found = {};
    for (var i = 0; i < bases.length; i++) {
      if (i > 0 && !found[bases[i]]) break;
      var raw;
      try { raw = await this.send('01' + bases[i], 6000); } catch (e) { break; }
      parseSupportedPids(bases[i], raw).forEach(function (pid) { found[pid] = true; });
    }
    this.supportedPids = Object.keys(found).sort();
    return this.supportedPids;
  };

  Elm327.prototype.readPid = async function (pid) {
    var raw = await this.send('01' + pid);
    var v = parsePid(pid, raw);
    return v !== null ? v : parsePidRaw(pid, raw);
  };

  Elm327.prototype.readDtcs = async function (mode) {
    mode = mode || '03';
    var raw = await this.send(mode, 6000);
    return parseDtcs(raw, mode);
  };

  Elm327.prototype.clearDtcs = async function () {
    var raw = await this.send('04', 6000);
    return /44/.test(String(raw));
  };

  Elm327.prototype.readVin = async function () {
    var raw = await this.send('0902', 6000);
    return parseVin(raw);
  };

  Elm327.prototype.readReadiness = async function () {
    var raw = await this.send('0101', 6000);
    return parseReadiness(raw);
  };

  Elm327.prototype.readMode06 = async function () {
    var raw = await this.send('06', 8000);
    return parseMode06(raw);
  };

  Elm327.prototype.readVehicleInfo = async function () {
    var vin = null, calIds = [], cvn = [];
    try { vin = await this.readVin(); } catch (e) {}
    try {
      var rawCal = await this.send('0904', 6000);
      calIds = parseCalIds(rawCal);
    } catch (e) {}
    try {
      var rawCvn = await this.send('0906', 6000);
      cvn = parseCvn(rawCvn);
    } catch (e) {}
    return { vin: vin, calIds: calIds, cvn: cvn };
  };

  // Freeze frame completo: DTC (020200) + valor congelado de cada PID pedido.
  // Sin DTC de freeze no se piden los PID (no hay frame que leer).
  Elm327.prototype.readFreezeFrame = function (pids) {
    var self = this;
    return this.readFreezeDtc().then(function (dtc) {
      var out = { dtc: dtc || null, frame: 0, pids: {} };
      if (!dtc) return out;
      var list = (pids || []).filter(function (pid) { return pid !== '02'; });
      return list.reduce(function (chain, pid) {
        return chain.then(function () {
          return self.send('02' + pid + '00').then(function (raw) {
            var value = parseFreezePid(pid, raw);
            if (value !== null) out.pids[pid] = value;
          }).catch(function () { /* PID sin freeze: se omite */ });
        });
      }, Promise.resolve()).then(function () { return out; });
    });
  };

  Elm327.prototype.readFreezeDtc = async function () {
    var raw = await this.send('0202', 6000);
    return parseFreezeDtc(raw);
  };

  global.OBD = {
    PIDS: PIDS,
    KEY_PIDS: KEY_PIDS,
    FAST_PIDS: FAST_PIDS,
    SLOW_PIDS: SLOW_PIDS,
    READINESS_MONITORS: READINESS_MONITORS,
    hexBytes: hexBytes,
    parsePid: parsePid,
    parseSupportedPids: parseSupportedPids,
    parsePidRaw: parsePidRaw,
    decodeDtc: decodeDtc,
    parseDtcs: parseDtcs,
    parseVin: parseVin,
    parseFreezeDtc: parseFreezeDtc,
    parseFreezePid: parseFreezePid,
    parseReadiness: parseReadiness,
    parseMode06: parseMode06,
    parseMode09String: parseMode09String,
    parseCalIds: parseCalIds,
    parseCvn: parseCvn,
    Elm327: Elm327
  };
})(typeof window !== 'undefined' ? window : globalThis);
