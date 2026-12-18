// OBD2 Escáner — simulador (modo demo).
// Genera datos realistas de una sesión de manejo sin adaptador, con la misma
// interfaz que el ELM327 real (readPid / readDtcs / clearDtcs / readVin).
// Ciclo: ralentí -> acelera -> crucero -> frena -> ralentí, en bucle.
(function (global) {
  'use strict';

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function noise(amp) { return (Math.random() * 2 - 1) * amp; }

  var PHASES = [
    { name: 'ralenti',  dur: 8  },  // parado, motor en ralentí
    { name: 'acelera',  dur: 12 },  // acelera hasta ~105 km/h (permite medir 0-100)
    { name: 'crucero',  dur: 16 },  // mantiene ~100 km/h
    { name: 'frena',    dur: 9  },  // frena hasta parar
    { name: 'ralenti',  dur: 6  }
  ];

  function DemoSim() { this.reset(); }

  DemoSim.prototype.reset = function () {
    this.t = 0;                 // segundos de sesión
    this.phaseIdx = 0;
    this.phaseT = 0;
    this.speed = 0;
    this.rpm = 820;
    this.coolant = 36;          // motor frío al arrancar
    this.iat = 31;
    this.throttle = 0;
    this.load = 18;
    this.fuel = 62;
    this.voltage = 14.1;
    this.maf = 3.2;
    this.stft = 1.5;
    this.ltft = 2.0;
    this.o2 = 0.45;
    this.o2b = 0.62; // O2 banco 1 sensor 2 (PID 15, clave en v8)
    this.map = 32;
    this.timing = 12;
    this.fault = false;         // falla simulada (inyecta P0300 + P0171)
    this.vin = '3D7HU18D84G123456'; // VIN de ejemplo (Ram 2500)
  };

  // Avanza 0.5 s de manejo simulado.
  DemoSim.prototype.tick = function () {
    var dt = 0.5;
    this.t += dt;
    var phase = PHASES[this.phaseIdx];
    this.phaseT += dt;
    if (this.phaseT >= phase.dur) { this.phaseIdx = (this.phaseIdx + 1) % PHASES.length; this.phaseT = 0; phase = PHASES[this.phaseIdx]; }

    var targetSpeed = 0, targetThrottle = 0;
    if (phase.name === 'ralenti') { targetSpeed = 0; targetThrottle = 0; }
    else if (phase.name === 'acelera') { targetSpeed = 105; targetThrottle = 62; }
    else if (phase.name === 'crucero') { targetSpeed = 100; targetThrottle = 30; }
    else if (phase.name === 'frena') { targetSpeed = 0; targetThrottle = 0; }

    // Velocidad se acerca al objetivo con inercia. Acelera con ritmo realista:
    // 0-100 km/h en unos 9 s (como la Ram 4.7), no de golpe.
    var rate = phase.name === 'acelera' ? 0.16 : phase.name === 'frena' ? 0.55 : 0.25;
    this.speed += (targetSpeed - this.speed) * rate * dt * 2;
    if (this.speed < 0.5 && targetSpeed === 0) this.speed = 0;
    this.speed = clamp(this.speed, 0, 120);

    this.throttle = clamp(targetThrottle + noise(3) + (phase.name === 'acelera' ? 8 : 0), 0, 92);
    if (this.speed === 0 && phase.name === 'ralenti') this.throttle = 0;

    // RPM: ralentí ~820; en marcha ~800 + velocidad*30 + carga del acelerador.
    var rpmTarget = this.speed === 0 ? 820 : 950 + this.speed * 26 + this.throttle * 6;
    if (this.fault && this.speed > 0) rpmTarget += noise(120); // ralentí inestable con falla
    this.rpm = clamp(this.rpm + (rpmTarget - this.rpm) * 0.5 + noise(25), 750, 4200);

    // Refrigerante: calienta de 36 a ~92 °C en unos 3 minutos.
    var coolantTarget = this.t < 180 ? 36 + (92 - 36) * (this.t / 180) : 92;
    this.coolant = clamp(this.coolant + (coolantTarget - this.coolant) * 0.05 + noise(0.1), 30, 96);
    this.iat = clamp(30 + this.speed * 0.02 + noise(0.5), 25, 45);
    this.load = clamp(16 + this.throttle * 0.75 + noise(2), 8, 96);
    this.fuel = Math.max(4, this.fuel - dt * 0.0004);
    this.voltage = clamp(14.0 + noise(0.15), 13.6, 14.4);
    this.maf = clamp(this.rpm / 260 + this.throttle * 0.12 + noise(0.3), 2, 90);
    this.map = clamp(30 + this.throttle * 0.7 + noise(1), 28, 100);
    this.timing = clamp(10 + this.throttle * 0.25 + noise(1), 4, 38);
    // Ajustes de combustible: con falla de mezcla pobre, LTFT se va a +14%.
    this.stft = clamp((this.fault ? 6 : 1) + noise(2.5), -12, 18);
    this.ltft = clamp((this.fault ? 13 : 2) + noise(0.8), -8, 20);
    // O2 oscila 0.1-0.9 V; con mezcla pobre se queda bajo.
    this.o2 = this.fault ? clamp(0.12 + noise(0.08), 0.05, 0.4)
                         : clamp(0.45 + Math.sin(this.t * 2.2) * 0.35, 0.08, 0.92);
    this.o2b = clamp(0.62 + Math.sin(this.t * 0.7) * 0.08 + noise(0.02), 0.1, 0.9);
  };

  DemoSim.prototype.values = function () {
    return {
      '04': +this.load.toFixed(1), '05': +this.coolant.toFixed(0),
      '06': +this.stft.toFixed(1), '07': +this.ltft.toFixed(1),
      '0B': +this.map.toFixed(0), '0C': Math.round(this.rpm),
      '0D': Math.round(this.speed), '0E': +this.timing.toFixed(1),
      '0F': +this.iat.toFixed(0), '10': +this.maf.toFixed(1),
      '11': +this.throttle.toFixed(0), '14': +this.o2.toFixed(2), '15': +this.o2b.toFixed(2),
      '2F': +this.fuel.toFixed(0), '42': +this.voltage.toFixed(1)
    };
  };

  DemoSim.prototype.readPid = async function (pid) {
    // Latencia por PID: el ciclo v8 (9 clave + 1 lento) dura ~0.5 s.
    await sleep(25 + Math.random() * 50);
    var v = this.values()[String(pid).toUpperCase()];
    return (typeof v === 'number') ? v : null;
  };

  DemoSim.prototype.readDtcs = async function (mode) {
    await sleep(120);
    if (mode === '07') return this.fault ? ['P0300'] : []; // pendiente
    if (mode === '0A') return this.fault ? ['P0300'] : []; // permanente
    return this.fault ? ['P0300', 'P0171'] : [];
  };

  DemoSim.prototype.clearDtcs = async function () {
    await sleep(150);
    this.fault = false;
    return true;
  };

  DemoSim.prototype.readVin = async function () {
    await sleep(150);
    return this.vin;
  };

  // Freeze frame simulado: mismo contrato que el ELM327 real.
  DemoSim.prototype.readFreezeFrame = function (pids) {
    var self = this;
    return this.readFreezeDtc().then(function (dtc) {
      var out = { dtc: dtc || null, frame: 0, pids: {} };
      if (!dtc) return out;
      return (pids || []).filter(function (pid) { return pid !== '02'; }).reduce(function (chain, pid) {
        return chain.then(function () {
          return self.readPid(pid).then(function (value) {
            if (value !== null && value !== undefined) out.pids[pid] = value;
          }).catch(function () { /* PID sin freeze: se omite */ });
        });
      }, Promise.resolve()).then(function () { return out; });
    });
  };

  DemoSim.prototype.readFreezeDtc = async function () {
    await sleep(100);
    return this.fault ? 'P0300' : null;
  };

  // Diagnóstico profundo (datos simulados, misma forma que el ELM327 real).
  DemoSim.prototype.readReadiness = async function () {
    await sleep(120);
    var m = function (id, name, supported, complete) {
      return { id: id, name: name, supported: supported, complete: complete };
    };
    return {
      mil: this.fault,
      dtcCount: this.fault ? 2 : 0,
      monitors: [
        m('misfire', 'Fallas de encendido', true, !this.fault),
        m('fuel', 'Sistema de combustible', true, true),
        m('comprehensive', 'Componentes generales', true, true),
        m('catalyst', 'Catalizador', true, true),
        m('heated-catalyst', 'Catalizador calentado', true, true),
        m('evap', 'EVAP (vapores de gasolina)', true, false),
        m('secondary-air', 'Aire secundario', false, false),
        m('ac', 'Aire acondicionado (refrigerante)', false, false),
        m('o2', 'Sensor de oxígeno', true, true),
        m('o2-heater', 'Calentador del sensor O2', true, true),
        m('egr', 'EGR / VVT', true, true)
      ]
    };
  };

  DemoSim.prototype.readMode06 = async function () {
    await sleep(150);
    return [
      { mid: 0x0B, tid: 0x0B, label: 'Fallas de encendido', value: this.fault ? 128 : 3, min: 0, max: 100, pass: !this.fault },
      { mid: 0x01, tid: 0x01, label: 'Sensor de oxígeno', value: 450, min: 100, max: 900, pass: true },
      { mid: 0x0A, tid: 0x0A, label: 'EVAP', value: 12, min: 0, max: 50, pass: true },
      { mid: 0x21, tid: 0x21, label: 'Catalizador', value: 88, min: 60, max: 100, pass: true }
    ];
  };

  DemoSim.prototype.readVehicleInfo = async function () {
    await sleep(150);
    return { vin: this.vin, calIds: ['68450875AA', '68450876AB'], cvn: ['A1B2C3D4'] };
  };

  // Codificación de ejemplo (DEMO). En el vehículo real solo se lee lo que
  // el módulo entrega; aquí se devuelve la muestra de CODING.
  DemoSim.prototype.readCoding = async function () {
    await sleep(120);
    return (typeof window !== 'undefined' && window.CODING) ? window.CODING.SAMPLE : null;
  };

  DemoSim.prototype.getProtocol = async function () {
    return { protocol: 'ISO 15765-4 CAN 11/500 (simulado)' };
  };

  DemoSim.prototype.injectFault = function () { this.fault = true; };
  DemoSim.prototype.clearFault = function () { this.fault = false; };

  global.DemoSim = DemoSim;
})(typeof window !== 'undefined' ? window : globalThis);
