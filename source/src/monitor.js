// Live patient monitor: ECG lead II, pleth, capnography + numerics.
// Waveform morphology ported from source/ecg_draw.py (same textbook rules as the printed strips).
(function () {
  const FS = 250;
  const NORMAL_II = { p: .15, q: -.05, r: 1.0, s: -.15, t: .30 };
  const PATTERN_II = {
    normal: {}, anterior_stemi: { st: -.08, t: .12 }, hyperk: { t: .9 }, lbbb: {},
    na_block: { w: 1.5, ws: 2.3 }, nste: { st: -.10, t: .12 }, inferior_stemi: { st: .26, t: .50 },
  };
  const g = (t, mu, sd, a) => a * Math.exp(-((t - mu) ** 2) / (2 * sd * sd));
  const sig = (x, k) => 1 / (1 + Math.exp(-x * k));

  function beat(t, m, hr) {
    if (t < -0.2 || t > 0.8) return 0;
    const rr = 60 / hr, qt = 0.40 * Math.sqrt(rr), tpk = qt - 0.09;
    const w = m.w || 1, ws = m.ws || w;
    let y = g(t, -0.10, 0.022, m.p);
    y += g(t, 0.005 * w, 0.008 * ws, m.q) + g(t, 0.035 * w, 0.010 * ws, m.r) + g(t, 0.065 * w, 0.011 * ws, m.s);
    if (m.st) y += m.st * sig(t - 0.075, 250) * (1 - sig(t - (tpk + 0.05), 40));
    y += g(t, tpk, 0.045, m.t);
    return y;
  }
  function vtBeat(t) { if (t < -0.1 || t > 0.6) return 0; return g(t, 0.06, 0.035, 1.3) + g(t, 0.22, 0.06, -0.45); }

  function lerp(a, b, f) { return a + (b - a) * f; }
  function num(v) { return (v === null || v === undefined || v === '') ? null : Number(v); }
  function parseBP(s) { const m = /(\d+)\s*\/\s*(\d+)/.exec(s || ''); return m ? [Number(m[1]), Number(m[2])] : null; }

  class Monitor {
    constructor(canvas) {
      this.c = canvas; this.ctx = canvas.getContext('2d');
      this.state = null; this.target = null; this.from = null; this.tStart = 0; this.trendSec = 12;
      this.t = 0; this.x = 0; this.prev = null; this.onsets = []; this.nextOnset = 0.2; this.breathT = 0;
      this.vfSeed = []; for (let i = 0; i < 6; i++) this.vfSeed.push([3.5 + Math.random() * 3.5, .15 + Math.random() * .2, Math.random() * 6.28]);
      this.cprOn = true; this.running = false; this.last = 0;
    }
    set(params, instant) {
      const p = Object.assign({}, params);
      p.bp = parseBP(p.nibp);
      if (!this.state || instant) { this.state = p; this.cur = this.numsOf(p); this.from = this.cur; this.target = this.cur; this.tStart = this.t; return; }
      this.from = Object.assign({}, this.cur); this.target = this.numsOf(p); this.tStart = this.t; this.state = p;
    }
    numsOf(p) { return { hr: num(p.hr) || 0, spo2: num(p.spo2), etco2: num(p.etco2) || 0, rr: num(p.rr) || 0, sbp: p.bp ? p.bp[0] : null, dbp: p.bp ? p.bp[1] : null, map: num(p.map_) }; }
    numsNow() {
      const f = Math.min(1, (this.t - this.tStart) / this.trendSec);
      const o = {}; for (const k in this.target) { const a = this.from[k], b = this.target[k]; o[k] = (a === null || b === null) ? b : lerp(a, b, f); }
      this.cur = o; this.bpDone = f >= 1; return o;
    }
    rhythm() { return this.state.kind || 'sinus'; }
    ecgAt(t, n) {
      const k = this.rhythm();
      if (k === 'vf') { let y = 0; for (const [f, a, ph] of this.vfSeed) y += a * Math.sin(2 * Math.PI * f * t + ph); return y * (0.75 + 0.35 * Math.sin(2 * Math.PI * 0.35 * t + 1)) + this.cprArt(t); }
      if (k === 'asystole') return 0.03 * Math.sin(2 * Math.PI * 0.2 * t) + (Math.random() - .5) * 0.01 + this.cprArt(t);
      const hr = Math.max(n.hr, 1);
      while (this.nextOnset < t + 0.8) {
        this.onsets.push(this.nextOnset);
        const rr = 60 / hr;
        this.nextOnset += (k === 'afib') ? rr * (0.6 + Math.random() * 0.85) : rr + (Math.random() - .5) * 0.008;
      }
      while (this.onsets.length > 6) this.onsets.shift();
      const m = Object.assign({}, NORMAL_II, PATTERN_II[this.state.pattern] || {});
      if (k === 'afib' || k === 'svt') m.p = 0;
      let y = 0;
      for (const o of this.onsets) y += (k === 'vt') ? vtBeat(t - o) : beat(t - o, m, hr);
      if (k === 'afib') y += 0.035 * Math.sin(2 * Math.PI * 6.3 * t) * Math.sin(2 * Math.PI * 0.9 * t + 1) + 0.02 * Math.sin(2 * Math.PI * 8.7 * t);
      y += (Math.random() - .5) * 0.012 + 0.02 * Math.sin(2 * Math.PI * 0.25 * t);
      return y + this.cprArt(t);
    }
    cprArt(t) { if (!this.state.cpr || !this.cprOn) return 0; const ph = (t * 110 / 60) % 1; return 0.9 * Math.exp(-((ph - 0.3) ** 2) / 0.012) - 0.25; }
    plethAt(t, n) {
      const k = this.rhythm();
      if (k === 'vf' || k === 'asystole' || n.spo2 === null || n.spo2 === undefined) return this.state.cpr && this.cprOn ? 0.25 * Math.max(0, Math.sin(2 * Math.PI * 110 / 60 * t)) : 0;
      if (this.state.cpr && this.cprOn) return 0.25 * Math.max(0, Math.sin(2 * Math.PI * 110 / 60 * t));
      const last = this.onsets.filter(o => o + 0.12 <= t).pop();
      if (last === undefined) return 0;
      const rr = 60 / Math.max(n.hr, 1), ph = Math.min(1, (t - last - 0.12) / rr);
      return (ph < .25 ? Math.sin(ph / .25 * Math.PI / 2) : Math.exp(-(ph - .25) * 3.2)) + .12 * Math.exp(-((ph - .5) ** 2) / .003);
    }
    capAt(t, n) {
      if (!n.rr || !n.etco2) return 0;
      const br = 60 / n.rr; const ph = (t % br) / br;
      let c;
      if (this.state.capno === 'shark') c = ph < .35 ? 0 : (ph < .85 ? (1 - Math.exp(-(ph - .35) * 7)) / (1 - Math.exp(-3.5)) : Math.max(0, 1 - (ph - .85) / .05));
      else c = ph < .40 ? 0 : (ph < .43 ? (ph - .40) / .03 * .92 : (ph < .93 ? .92 + (ph - .43) * .16 : Math.max(0, 1 - (ph - .93) / .03)));
      return Math.max(0, c) * n.etco2;
    }
    start() { if (this.running) return; this.running = true; this.last = performance.now(); const loop = (now) => { if (!this.running) return; this.step(now); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
    stop() { this.running = false; }
    resize() {
      const r = this.c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
      this.c.width = Math.round(r.width * d); this.c.height = Math.round(r.height * d); this.d = d; this.x = 0; this.prev = null;
      this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, this.c.width, this.c.height);
    }
    step(now) {
      if (!this.state) return;
      if (!this.d) this.resize();
      const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
      const ctx = this.ctx, W = this.c.width, H = this.c.height, d = this.d;
      const waveW = W * 0.68, sweepSec = 5, pxPerSec = waveW / sweepSec;
      const rows = [[0.04, 0.38, '#38E54D'], [0.42, 0.66, '#2EC5FF'], [0.70, 0.96, '#FFD23F']];
      const nSamp = Math.max(1, Math.round(dt * FS));
      const n = this.numsNow();
      for (let i = 0; i < nSamp; i++) {
        this.t += 1 / FS;
        const vals = [this.ecgAt(this.t, n), this.plethAt(this.t, n), this.capAt(this.t, n)];
        const x = this.x;
        ctx.fillStyle = '#000'; ctx.fillRect(x, 0, Math.max(2, 14 * d), H);
        const ys = rows.map((r, j) => {
          const top = r[0] * H, bot = r[1] * H, h = bot - top;
          if (j === 0) return top + h * 0.62 - vals[0] * h * 0.42;
          if (j === 1) return bot - 4 * d - vals[1] * (h - 10 * d) * 0.85;
          return bot - 2 * d - Math.min(vals[2], 60) / 60 * (h - 6 * d);
        });
        if (this.prev && x > this.prev.x) {
          rows.forEach((r, j) => { ctx.strokeStyle = r[2]; ctx.lineWidth = 2 * d; ctx.beginPath(); ctx.moveTo(this.prev.x, this.prev.ys[j]); ctx.lineTo(x, ys[j]); ctx.stroke(); });
        }
        this.prev = { x, ys };
        this.x += pxPerSec / FS;
        if (this.x > waveW) { this.x = 0; this.prev = null; }
      }
      this.drawNums(n, W, H, waveW, d, rows);
    }
    drawNums(n, W, H, waveW, d, rows) {
      const ctx = this.ctx, k = this.rhythm();
      const x0 = waveW + 18 * d, w = W - x0 - 12 * d;
      ctx.fillStyle = '#000'; ctx.fillRect(waveW + 2 * d, 0, W - waveW, H);
      ctx.strokeStyle = '#222'; ctx.lineWidth = d; ctx.beginPath(); ctx.moveTo(waveW + 8 * d, 0); ctx.lineTo(waveW + 8 * d, H); ctx.stroke();
      const F = '-apple-system, Helvetica, Arial';
      const fit = (txt, maxW, maxH, bold) => { let s = maxH; ctx.font = `${bold ? 'bold ' : ''}${s}px ${F}`; const tw = ctx.measureText(txt).width; if (tw > maxW) s = s * maxW / tw; return Math.floor(s); };
      const box = (lab, txt, col, top, bot, alarm, side) => {
        const lh = 13 * d; ctx.fillStyle = col; ctx.font = `${lh}px ${F}`; ctx.fillText(lab, x0, top + lh + 2 * d);
        const avail = bot - top - lh - 10 * d;
        const s = fit(txt, side ? w * 0.6 : w, avail * 0.92, true);
        ctx.fillStyle = alarm ? '#FF5050' : col; ctx.font = `bold ${s}px ${F}`; ctx.fillText(txt, x0, top + lh + 6 * d + s * 0.86);
        if (side) { const ss = fit(side, w * 0.36, avail * 0.45, false); ctx.fillStyle = col; ctx.font = `${ss}px ${F}`; ctx.fillText(side, x0 + w * 0.64, top + lh + 6 * d + s * 0.86); }
      };
      const flash = Math.floor(this.t * 2) % 2 === 0;
      const noPulse = (k === 'vf' || k === 'asystole');
      const hrTxt = noPulse ? '---' : String(Math.round(n.hr));
      const sp = (n.spo2 === null || n.spo2 === undefined || noPulse) ? '--' : String(Math.round(n.spo2));
      const bp = (n.sbp === null) ? '---/---' : `${Math.round(n.sbp)}/${Math.round(n.dbp)}`;
      const mapTxt = n.map ? ` (${Math.round(n.map)})` : '';
      const r0 = rows[0], r1 = rows[1], r2 = rows[2];
      box('HR  bpm', hrTxt, '#38E54D', r0[0] * H, r0[1] * H, !noPulse && (n.hr > 150 || n.hr < 50) && flash);
      const mid = (r1[0] + r1[1]) / 2 * H;
      box('SpO2  %', sp, '#2EC5FF', r1[0] * H - 6 * d, mid, sp !== '--' && n.spo2 < 90 && flash);
      box('NIBP  mmHg', bp + mapTxt, '#EEEEEE', mid, r1[1] * H, n.sbp !== null && n.sbp < 90 && flash);
      box('EtCO2  mmHg', String(Math.round(n.etco2 || 0)), '#FFD23F', r2[0] * H, r2[1] * H, false, `RR ${Math.round(n.rr || 0)}`);
      ctx.font = `${12 * d}px ${F}`;
      ctx.fillStyle = '#38E54D'; ctx.fillText('II  x1', 6 * d, r0[0] * H + 12 * d);
      ctx.fillStyle = '#2EC5FF'; ctx.fillText('Pleth', 6 * d, r1[0] * H + 12 * d);
      ctx.fillStyle = '#FFD23F'; ctx.fillText('CO2', 6 * d, r2[0] * H + 12 * d);
    }
  }
  window.LiveMonitor = Monitor;
})();
