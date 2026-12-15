// Kara · OBD2 — telemetría: gráficas en vivo, mínimos/máximos y cronómetro 0–100.
// Canvas sin dependencias. Si el navegador no da contexto 2D (pruebas sin
// canvas real), no dibuja y no falla: los datos se siguen guardando.
(function (global) {
  'use strict';

  var MAX_POINTS = 120; // ~2 min a 1 muestra por segundo aprox.

  function Chart(canvasId, opts) {
    this.canvas = null;
    this.id = canvasId;
    this.min = opts.min; this.max = opts.max;
    this.color = opts.color || '#e10600';
    this.series = [];
  }

  Chart.prototype.push = function (v) {
    if (typeof v !== 'number' || !isFinite(v)) return;
    this.series.push(v);
    if (this.series.length > MAX_POINTS) this.series.shift();
  };

  Chart.prototype.draw = function () {
    if (!this.canvas) {
      if (typeof document === 'undefined') return;
      this.canvas = document.getElementById(this.id);
      if (!this.canvas) return;
    }
    var ctx = this.canvas.getContext ? this.canvas.getContext('2d') : null;
    if (!ctx) return; // sin canvas real (pruebas): no dibujar, no fallar.
    var w = this.canvas.clientWidth || 300, h = this.canvas.clientHeight || 90;
    var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // Rejilla mínima.
    ctx.strokeStyle = '#2b2b2b'; ctx.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach(function (f) {
      ctx.beginPath(); ctx.moveTo(0, h * f); ctx.lineTo(w, h * f); ctx.stroke();
    });
    if (this.series.length < 2) return;
    var range = this.max - this.min || 1;
    ctx.strokeStyle = this.color; ctx.lineWidth = 2; ctx.beginPath();
    this.series.forEach(function (v, i) {
      var x = (i / (MAX_POINTS - 1)) * w;
      var y = h - 4 - ((Math.max(this.min, Math.min(this.max, v)) - this.min) / range) * (h - 8);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }, this);
    ctx.stroke();
    // Punto actual.
    var last = this.series[this.series.length - 1];
    var lx = ((this.series.length - 1) / (MAX_POINTS - 1)) * w;
    var ly = h - 4 - ((Math.max(this.min, Math.min(this.max, last)) - this.min) / range) * (h - 8);
    ctx.fillStyle = '#ff5148'; ctx.beginPath(); ctx.arc(lx, ly, 3.5, 0, Math.PI * 2); ctx.fill();
  };

  // ---------- Mínimos y máximos ----------
  var MM = {
    '0C': { label: 'RPM', min: true, max: true },
    '0D': { label: 'Velocidad', min: false, max: true },
    '05': { label: 'Refrigerante', min: false, max: true },
    '42': { label: 'Voltaje', min: true, max: true },
    '07': { label: 'Ajuste largo', min: true, max: true }
  };

  var mm = {};

  function mmReset() { mm = {}; }

  function mmUpdate(data) {
    Object.keys(MM).forEach(function (pid) {
      var v = data[pid];
      if (typeof v !== 'number' || !isFinite(v)) return;
      if (!mm[pid]) mm[pid] = { min: v, max: v };
      if (v < mm[pid].min) mm[pid].min = v;
      if (v > mm[pid].max) mm[pid].max = v;
    });
  }

  function mmRender(el) {
    if (!el) return;
    var keys = Object.keys(mm);
    if (!keys.length) { el.innerHTML = '<p class="muted">Conéctate para empezar a registrar.</p>'; return; }
    var html = '';
    keys.forEach(function (pid) {
      var def = MM[pid], m = mm[pid];
      var parts = [];
      if (def.min) parts.push('mín ' + fmtNum(m.min, pid));
      if (def.max) parts.push('máx ' + fmtNum(m.max, pid));
      html += '<div class="monitor-row"><span class="m-name">' + def.label + '</span><span>' + parts.join(' · ') + '</span></div>';
    });
    el.innerHTML = html;
  }

  function fmtNum(v, pid) {
    if (pid === '42' || pid === '07') return Number(v).toFixed(1);
    return String(Math.round(v));
  }

  // ---------- Cronómetro 0–100 km/h ----------
  var timer = { state: 'idle', startTs: 0, lastMs: null, bestMs: null };

  function loadBest() {
    try {
      var b = (typeof localStorage !== 'undefined') ? localStorage.getItem('kara.obd2.best0100') : null;
      timer.bestMs = b ? parseInt(b, 10) : null;
    } catch (e) { timer.bestMs = null; }
  }
  loadBest();

  function timerArm() {
    timer.state = 'armed'; timer.startTs = 0;
  }

  function timerReset() {
    timer.state = 'idle'; timer.startTs = 0; timer.lastMs = null;
  }

  // speed en km/h, nowMs = Date.now(). Devuelve el estado actual.
  function timerUpdate(speed, nowMs) {
    if (timer.state === 'armed' && typeof speed === 'number' && speed >= 2) {
      timer.state = 'running'; timer.startTs = nowMs;
    } else if (timer.state === 'running') {
      if (typeof speed === 'number' && speed >= 100) {
        timer.lastMs = nowMs - timer.startTs;
        timer.state = 'done';
        if (!timer.bestMs || timer.lastMs < timer.bestMs) {
          timer.bestMs = timer.lastMs;
          try { if (typeof localStorage !== 'undefined') localStorage.setItem('kara.obd2.best0100', String(timer.bestMs)); } catch (e) {}
        }
      } else if (typeof speed === 'number' && speed < 1) {
        timer.state = 'armed'; // se detuvo antes de llegar: a armar de nuevo
      }
    }
    return timer.state;
  }

  function fmtMs(ms) {
    if (ms === null || ms === undefined) return '—';
    return (ms / 1000).toFixed(1) + ' s';
  }

  function timerRender(valueEl, stateEl, bestEl, nowMs) {
    if (valueEl) {
      if (timer.state === 'running') valueEl.textContent = fmtMs(nowMs - timer.startTs);
      else if (timer.state === 'done') valueEl.textContent = fmtMs(timer.lastMs);
      else valueEl.textContent = '—';
    }
    if (stateEl) {
      stateEl.textContent =
        timer.state === 'armed' ? 'Listo: arranca cuando quieras, el cronómetro empieza solo al moverte.' :
        timer.state === 'running' ? 'Midiendo… ¡a fondo hasta los 100 km/h!' :
        timer.state === 'done' ? 'Tiempo registrado: ' + fmtMs(timer.lastMs) + '. Toca “Medir 0–100” para otra vuelta.' :
        'Toca “Medir 0–100” con el vehículo parado. El cronómetro arranca solo al acelerar y se detiene a los 100 km/h.';
    }
    if (bestEl) bestEl.textContent = fmtMs(timer.bestMs);
  }

  // ---------- Fachada ----------
  var charts = {};
  var lastDraw = 0;

  function getCharts() {
    if (!charts.rpm) {
      charts.rpm = new Chart('ch-rpm', { min: 0, max: 6000 });
      charts.coolant = new Chart('ch-coolant', { min: 0, max: 120 });
      charts.throttle = new Chart('ch-throttle', { min: 0, max: 100 });
      charts.ltft = new Chart('ch-ltft', { min: -20, max: 20 });
    }
    return charts;
  }

  function push(data) {
    var c = getCharts();
    if (data['0C'] !== undefined) c.rpm.push(data['0C']);
    if (data['05'] !== undefined) c.coolant.push(data['05']);
    if (data['11'] !== undefined) c.throttle.push(data['11']);
    if (data['07'] !== undefined) c.ltft.push(data['07']);
    mmUpdate(data);
  }

  function drawAll(nowMs) {
    nowMs = nowMs || Date.now();
    if (nowMs - lastDraw < 500) return; // dibujar máximo 2 veces por segundo
    lastDraw = nowMs;
    var c = getCharts();
    Object.keys(c).forEach(function (k) { c[k].draw(); });
  }

  function reset() {
    mmReset();
    timerReset();
    Object.keys(charts).forEach(function (k) { charts[k].series = []; });
  }

  global.TELEM = {
    Chart: Chart,
    push: push,
    drawAll: drawAll,
    reset: reset,
    mmRender: mmRender,
    timerArm: timerArm,
    timerReset: timerReset,
    timerUpdate: timerUpdate,
    timerRender: timerRender,
    fmtMs: fmtMs,
    _timer: timer,
    _mm: function () { return mm; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
