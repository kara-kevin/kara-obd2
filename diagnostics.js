// Kara · OBD2 — diagnóstico profundo (render).
// Convierte los datos ya parseados por OBD (readiness, Modo 06, Modo 09,
// DTCs por tipo) en HTML listo para mostrar. No toca el adaptador.
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function badge(text, cls) {
    return ' <span class="badge ' + (cls || '') + '">' + esc(text) + '</span>';
  }

  // data: { mil, dtcCount, monitors: [{name, supported, complete}] }
  function renderReadiness(data) {
    if (!data) return '<p class="notice error">No se pudo leer el estado. Este vehículo quizá no lo reporta.</p>';
    var html = '<div class="monitor-row"><span class="m-name">Testigo Check Engine (MIL)</span>' +
      (data.mil ? badge('PRENDIDO', 'bad') : badge('Apagado', 'ok')) + '</div>';
    html += '<div class="monitor-row"><span class="m-name">Códigos guardados según el módulo</span><strong>' + data.dtcCount + '</strong></div>';
    data.monitors.forEach(function (m) {
      var status = !m.supported ? badge('No aplica', '') : m.complete ? badge('Completo', 'ok') : badge('Incompleto', 'warn');
      html += '<div class="monitor-row"><span class="m-name">' + esc(m.name) + '</span>' + status + '</div>';
    });
    var incomplete = data.monitors.filter(function (m) { return m.supported && !m.complete; }).length;
    if (incomplete) {
      html += '<p class="muted small">Hay ' + incomplete + ' monitor(es) incompletos: el vehículo todavía no termina sus pruebas internas. Manejarlo un rato (ciudad + carretera) suele completarlos.</p>';
    } else {
      html += '<p class="notice ok">Todos los monitores soportados están completos.</p>';
    }
    return html;
  }

  // list: [{mid, tid, label, value, min, max, pass}]
  function renderMode06(list) {
    if (!list || !list.length) return '<p class="notice warn">Sin resultados. Este vehículo no reporta pruebas Modo 06, o el módulo no respondió.</p>';
    var html = '';
    list.forEach(function (t) {
      html += '<div class="monitor-row"><span class="m-name">' + esc(t.label) +
        ' <span class="muted small">MID $' + ('0' + t.mid.toString(16)).slice(-2).toUpperCase() + ' · TID $' + ('0' + t.tid.toString(16)).slice(-2).toUpperCase() + '</span></span>' +
        '<span><strong>' + t.value + '</strong> <span class="muted small">(' + t.min + '–' + t.max + ')</span> ' +
        (t.pass ? badge('PASA', 'ok') : badge('FALLA', 'bad')) + '</span></div>';
    });
    html += '<p class="muted small">Valores crudos del módulo; los límites los pone el propio módulo. Si una prueba marca FALLA, anota el MID/TID y revísalo con el manual del vehículo.</p>';
    return html;
  }

  // info: { vin, calIds: [], cvn: [] }
  function renderVehicleInfo(info) {
    if (!info) return '<p class="notice error">No se pudo leer la información del vehículo.</p>';
    var html = '<dl class="kv">';
    html += '<dt>VIN</dt><dd>' + esc(info.vin || 'no disponible') + '</dd>';
    html += '<dt>CALID</dt><dd>' + (info.calIds && info.calIds.length ? esc(info.calIds.join(', ')) : 'no disponible') + '</dd>';
    html += '<dt>CVN</dt><dd>' + (info.cvn && info.cvn.length ? esc(info.cvn.join(', ')) : 'no disponible') + '</dd>';
    html += '</dl>';
    if ((!info.calIds || !info.calIds.length) && (!info.cvn || !info.cvn.length)) {
      html += '<p class="muted small">Algunos vehículos (sobre todo los más viejos) no entregan CALID ni CVN por el puerto OBD2.</p>';
    }
    return html;
  }

  // groups: { stored: [], pending: [], permanent: [] }
  function renderDtcsByType(groups) {
    function groupHtml(title, codes, cls) {
      var h = '<h3 style="margin:12px 0 4px;font-size:16px">' + esc(title) + '</h3>';
      if (!codes.length) return h + '<p class="muted small">Ninguno.</p>';
      codes.forEach(function (c) {
        h += '<div class="dtc-item"><strong>' + esc(c) + '</strong> · ' + esc(global.DTC.describe(c)) + badge(title, cls) + '</div>';
      });
      return h;
    }
    var total = (groups.stored.length + groups.pending.length + groups.permanent.length);
    if (!total) return '<p class="notice ok">Sin códigos de falla en ninguna categoría.</p>';
    return groupHtml('Guardados', groups.stored, 'bad') +
      groupHtml('Pendientes', groups.pending, 'warn') +
      groupHtml('Permanentes', groups.permanent, 'red');
  }

  global.DIAG = {
    renderReadiness: renderReadiness,
    renderMode06: renderMode06,
    renderVehicleInfo: renderVehicleInfo,
    renderDtcsByType: renderDtcsByType
  };
})(typeof window !== 'undefined' ? window : globalThis);
