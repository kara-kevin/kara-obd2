// OBD2 Escáner — descripciones de códigos DTC en español.
// Códigos genéricos P0xxx más comunes. Si un código no está aquí, la app
// genera una descripción genérica por sistema (P=motor, C=chasis, B=carrocería, U=red).
(function (global) {
  'use strict';

  var DTC_DESCRIPTIONS = {
    // Aire / combustible
    'P0100': 'Falla en el circuito del sensor MAF (flujo de aire)',
    'P0101': 'Sensor MAF: lectura fuera de rango',
    'P0102': 'Sensor MAF: señal baja',
    'P0103': 'Sensor MAF: señal alta',
    'P0106': 'Sensor MAP: lectura fuera de rango',
    'P0107': 'Sensor MAP: señal baja',
    'P0108': 'Sensor MAP: señal alta',
    'P0110': 'Falla en el circuito del sensor de temp. de aire (IAT)',
    'P0112': 'Sensor IAT: señal baja (temp. muy alta)',
    'P0113': 'Sensor IAT: señal alta (temp. muy baja)',
    'P0115': 'Falla en el circuito del sensor de temp. del refrigerante',
    'P0116': 'Sensor de refrigerante: lectura fuera de rango',
    'P0117': 'Sensor de refrigerante: señal baja',
    'P0118': 'Sensor de refrigerante: señal alta',
    'P0120': 'Falla en el circuito del sensor de posición del acelerador (TPS)',
    'P0121': 'Sensor TPS: lectura fuera de rango',
    'P0122': 'Sensor TPS: señal baja',
    'P0123': 'Sensor TPS: señal alta',
    'P0125': 'El motor tarda demasiado en llegar a temperatura de trabajo',
    'P0128': 'Termostato: el refrigerante no llega a temperatura (termostato abierto)',
    // Mezcla
    'P0170': 'Mezcla incorrecta, banco 1',
    'P0171': 'Mezcla demasiado pobre, banco 1 (mucho aire o poca gasolina)',
    'P0172': 'Mezcla demasiado rica, banco 1 (mucha gasolina)',
    'P0174': 'Mezcla demasiado pobre, banco 2',
    'P0175': 'Mezcla demasiado rica, banco 2',
    // Encendido / fallas de encendido
    'P0300': 'Fallas de encendido aleatorias en varios cilindros',
    'P0301': 'Falla de encendido en el cilindro 1',
    'P0302': 'Falla de encendido en el cilindro 2',
    'P0303': 'Falla de encendido en el cilindro 3',
    'P0304': 'Falla de encendido en el cilindro 4',
    'P0305': 'Falla de encendido en el cilindro 5',
    'P0306': 'Falla de encendido en el cilindro 6',
    'P0307': 'Falla de encendido en el cilindro 7',
    'P0308': 'Falla de encendido en el cilindro 8',
    'P0310': 'Falla de encendido en el cilindro 10',
    'P0320': 'Falla en el circuito del sensor de posición del cigüeñal',
    'P0325': 'Falla en el circuito del sensor de detonación (knock), banco 1',
    'P0330': 'Falla en el circuito del sensor de detonación, banco 2',
    'P0335': 'Sensor de posición del cigüeñal: sin señal',
    'P0340': 'Falla en el circuito del sensor de posición del árbol de levas',
    'P0350': 'Falla en el circuito de la bobina de encendido',
    'P0351': 'Bobina de encendido A: falla en el circuito',
    'P0352': 'Bobina de encendido B: falla en el circuito',
    'P0353': 'Bobina de encendido C: falla en el circuito',
    'P0354': 'Bobina de encendido D: falla en el circuito',
    'P0355': 'Bobina de encendido E: falla en el circuito',
    'P0356': 'Bobina de encendido F: falla en el circuito',
    // Oxígeno / catalizador
    'P0130': 'Sensor de oxígeno B1S1: falla en el circuito',
    'P0131': 'Sensor de oxígeno B1S1: voltaje bajo',
    'P0132': 'Sensor de oxígeno B1S1: voltaje alto',
    'P0133': 'Sensor de oxígeno B1S1: respuesta lenta',
    'P0135': 'Sensor de oxígeno B1S1: falla en el calefactor',
    'P0136': 'Sensor de oxígeno B1S2: falla en el circuito',
    'P0137': 'Sensor de oxígeno B1S2: voltaje bajo',
    'P0138': 'Sensor de oxígeno B1S2: voltaje alto',
    'P0141': 'Sensor de oxígeno B1S2: falla en el calefactor',
    'P0150': 'Sensor de oxígeno B2S1: falla en el circuito',
    'P0155': 'Sensor de oxígeno B2S1: falla en el calefactor',
    'P0176': 'Sensor de composición del combustible: falla en el circuito',
    'P0420': 'Catalizador banco 1: eficiencia por debajo del límite',
    'P0430': 'Catalizador banco 2: eficiencia por debajo del límite',
    // Evaporativo (EVAP)
    'P0440': 'Fuga en el sistema de evaporación de combustible (EVAP)',
    'P0441': 'Flujo incorrecto en la purga del EVAP',
    'P0442': 'Fuga pequeña en el sistema EVAP',
    'P0443': 'Válvula de purga del EVAP: falla en el circuito',
    'P0446': 'Válvula de ventilación del EVAP: falla en el circuito',
    'P0455': 'Fuga grande en el sistema EVAP (revisar tapón de gasolina)',
    'P0456': 'Fuga muy pequeña en el sistema EVAP',
    // EGR
    'P0400': 'Flujo insuficiente en la válvula EGR',
    'P0401': 'Flujo insuficiente de recirculación de gases (EGR)',
    'P0402': 'Flujo excesivo de recirculación de gases (EGR)',
    'P0403': 'Válvula EGR: falla en el circuito',
    // Ralentí / velocidad
    'P0500': 'Falla en el circuito del sensor de velocidad del vehículo',
    'P0505': 'Control de ralentí (IAC): falla',
    'P0506': 'Ralentí más bajo de lo esperado',
    'P0507': 'Ralentí más alto de lo esperado',
    // Eléctrico
    'P0560': 'Voltaje del sistema fuera de rango',
    'P0562': 'Voltaje del sistema bajo (revisar batería y alternador)',
    'P0563': 'Voltaje del sistema alto',
    'P0600': 'Falla de comunicación en el bus serie',
    'P0601': 'Falla interna de memoria del módulo de control',
    'P0606': 'Falla del procesador del módulo de control',
    // Transmisión
    'P0700': 'Falla en el sistema de control de la transmisión',
    'P0705': 'Sensor de rango de la transmisión: falla en el circuito',
    'P0715': 'Sensor de velocidad de entrada de la transmisión: falla',
    'P0720': 'Sensor de velocidad de salida de la transmisión: falla',
    'P0730': 'Relación de cambios incorrecta',
    'P0740': 'Embrague del convertidor de torque: falla en el circuito',
    'P0750': 'Solenoide de cambio A: falla',
    'P0755': 'Solenoide de cambio B: falla',
    'P0760': 'Solenoide de cambio C: falla',
    'P0780': 'Falla en el cambio de marchas',
    // Combustible
    'P0087': 'Presión de combustible demasiado baja',
    'P0088': 'Presión de combustible demasiado alta',
    'P0190': 'Sensor de presión del riel de combustible: falla',
    'P0191': 'Sensor de presión del riel: lectura fuera de rango',
    'P0193': 'Sensor de presión del riel: señal alta',
    'P0230': 'Bomba de combustible: falla en el circuito',
    // Varios
    'P1100': 'Falla en el circuito del sensor MAF (código de fabricante)',
    'P1110': 'Válvula de control de aire de admisión: falla',
    'P1400': 'Sistema EGR / válvula de control: falla',
    'P1441': 'Flujo del sistema EVAP fuera de rango',
    'P1500': 'Señal del sensor de velocidad: falla',
    'P1600': 'Falla de comunicación del módulo de control',
    'P1684': 'La batería se desconectó en los últimos 50 arranques',
    'P1698': 'Sin mensajes del módulo de control de la transmisión',
    'P1899': 'Interruptor de estacionamiento/neutral: falla',
    'P2100': 'Motor del cuerpo de aceleración: circuito abierto',
    'P2111': 'Cuerpo de aceleración atascado abierto',
    'P2112': 'Cuerpo de aceleración atascado cerrado',
    'P2122': 'Sensor del pedal del acelerador: señal baja',
    'P2127': 'Sensor del pedal del acelerador: señal baja',
    'P2135': 'Sensores del acelerador: señales no coinciden',
    'P2181': 'Rendimiento del sistema de enfriamiento',
    'P2195': 'Sensor O2 B1S1 atascado en mezcla pobre',
    'P2196': 'Sensor O2 B1S1 atascado en mezcla rica',
    'P2227': 'Sensor de presión barométrica: fuera de rango',
    'P2237': 'Sensor O2 B1S1: circuito de corriente positivo abierto',
    'P2509': 'Voltaje de alimentación del módulo: intermitente'
  };

  function describe(code) {
    code = String(code || '').toUpperCase().trim();
    if (DTC_DESCRIPTIONS[code]) return DTC_DESCRIPTIONS[code];
    var sys = { 'P': 'tren motriz (motor/transmisión)', 'C': 'chasis (frenos/dirección)', 'B': 'carrocería', 'U': 'red de comunicación' }[code.charAt(0)] || 'sistema';
    var kind = code.charAt(1) === '0' ? 'genérico' : 'específico del fabricante';
    return 'Código ' + kind + ' de ' + sys + ' (' + code + '). Consulta el manual del vehículo para el detalle.';
  }

  global.DTC = { DESCRIPTIONS: DTC_DESCRIPTIONS, describe: describe };
})(typeof window !== 'undefined' ? window : globalThis);
