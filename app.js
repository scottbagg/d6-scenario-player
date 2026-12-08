/* District Six Scenario Player */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const app = $('#app');
  const CFG = window.D6CONFIG || {};
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('d6.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { localStorage.setItem('d6.' + k, JSON.stringify(v)); },
    del(k) { localStorage.removeItem('d6.' + k); },
  };
  const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'class') e.className = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(9)) { if (k === null || k === undefined || k === false) continue; e.append(k.nodeType ? k : document.createTextNode(String(k))); }
    return e;
  };
  function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, ms); }

  let DATA = null;
  let run = LS.get('run', null);
  const saveRun = () => { if (run) LS.set('run', run); else LS.del('run'); };

  // ---------- crypto ----------
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function decrypt(pin) {
    const enc = await (await fetch('data.enc', { cache: 'no-cache' }).catch(() => fetch('data.enc'))).json();
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  // ---------- lock ----------
  function renderLock(err) {
    app.innerHTML = '';
    const inp = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', placeholder: 'PIN' });
    const rem = h('input', { type: 'checkbox', checked: LS.get('remember', true) });
    const go = async () => {
      btn.disabled = true; btn.textContent = 'Opening...';
      try { DATA = await decrypt(inp.value.trim()); LS.set('remember', rem.checked); if (rem.checked) LS.set('pin', inp.value.trim()); afterUnlock(); }
      catch (e) { renderLock('That PIN did not open the scenarios.'); }
    };
    const btn = h('button', { class: 'primary', style: 'width:100%', onclick: go }, 'Open');
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    app.append(h('div', { class: 'lock' },
      h('h1', {}, 'District Six'), h('div', { class: 'muted' }, 'Scenario Player · instructors only'),
      inp, btn, h('label', { style: 'display:block;margin-top:14px' }, rem, ' Remember on this iPad'),
      err ? h('p', { style: 'color:var(--bad)' }, err) : null));
    setTimeout(() => inp.focus(), 50);
  }
  function afterUnlock() {
    cacheMedia();
    flushQueue();
    loadRoster();
    if (run && DATA.cases.find(c => c.id === run.caseId)) renderRun(); else { run = null; saveRun(); renderHome(); }
  }

  // ---------- offline media cache ----------
  let cacheStat = { done: 0, total: 0 };
  async function cacheMedia() {
    if (!('caches' in window)) return;
    try {
      const man = await (await fetch('manifest.json', { cache: 'no-cache' })).json();
      const cache = await caches.open('d6-media');
      cacheStat = { done: 0, total: man.media.length };
      for (const p of man.media) {
        if (!(await cache.match(p))) { try { await cache.add(p); } catch (e) { } }
        cacheStat.done++;
        const el = $('#cachestat'); if (el) el.textContent = cacheText();
      }
    } catch (e) { }
  }
  const cacheText = () => cacheStat.total ? (cacheStat.done >= cacheStat.total ? `Offline ready (${cacheStat.total} images)` : `Saving images for offline: ${cacheStat.done}/${cacheStat.total}`) : '';

  // ---------- gradebook ----------
  const gbUrl = () => LS.get('gburl', CFG.GRADEBOOK_URL || '');
  async function post(payload) {
    const url = gbUrl(); if (!url) throw new Error('no url');
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key: CFG.GRADEBOOK_KEY || '' }, payload)) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error || 'not ok'); return j;
  }
  async function flushQueue() {
    const q = LS.get('queue', []); if (!q.length) return;
    const left = [];
    for (const item of q) { try { await post(item); } catch (e) { left.push(item); } }
    LS.set('queue', left);
    if (q.length !== left.length) toast(`${q.length - left.length} saved result(s) sent to the gradebook`);
  }
  window.addEventListener('online', flushQueue);
  async function loadRoster() {
    const url = gbUrl(); if (!url) return;
    try { const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=roster&key=' + encodeURIComponent(CFG.GRADEBOOK_KEY || '')); const j = await r.json(); if (j.ok) LS.set('roster', j.roster); } catch (e) { }
  }

  // ---------- home ----------
  const SERIES = { M: 'Medical', T: 'Trauma', P: 'Behavioral', OB: 'OB' };
  const labShort = l => { const m = /(\d+ \w{3}) (\d{4})/.exec(l || ''); return m ? m[1] : ''; };
  function renderHome() {
    stopMonitor();
    const f = LS.get('filter', { lab: nextLab(), series: '', q: '' });
    app.innerHTML = '';
    const labs = DATA.labs.map(labShort);
    const list = h('div', { class: 'grid' });
    const draw = () => {
      list.innerHTML = '';
      const q = f.q.toLowerCase();
      const cs = DATA.cases.filter(c => (!f.lab || labShort(c.lab) === f.lab) && (!f.series || c.series === f.series) && (!q || (c.id + ' ' + c.title).toLowerCase().includes(q)));
      for (const c of cs) list.append(h('button', { class: 'case', onclick: () => renderSetup(c) },
        h('b', {}, `${c.id}  ${c.title}`),
        h('small', {}, [c.age ? `${c.age} y ${c.sex || ''}` : '', c.minutes ? ` · ${c.minutes} min` : ''].join('')), h('br'),
        h('span', { class: 'tag' + (/high/i.test(c.acuity || '') ? ' hp' : '') }, c.acuity || ''), labShort(c.lab) ? h('span', { class: 'tag' }, labShort(c.lab)) : null));
      if (!cs.length) list.append(h('p', { class: 'muted' }, 'No cases match.'));
      LS.set('filter', f);
    };
    const chips = (vals, key, names) => h('div', {}, vals.map(v => h('button', { class: 'chip' + (f[key] === v ? ' on' : ''), onclick: e => { f[key] = v; e.target.parentNode.querySelectorAll('.chip').forEach(x => x.classList.remove('on')); e.target.classList.add('on'); draw(); } }, names ? names(v) : v)));
    const q = h('input', { type: 'search', placeholder: 'Search cases', value: f.q, style: 'flex:1;min-width:200px' });
    q.addEventListener('input', () => { f.q = q.value; draw(); });
    const pending = LS.get('queue', []).length;
    app.append(h('div', { class: 'wrap' },
      h('div', { class: 'bar' }, h('h1', {}, 'Scenario Player'), h('span', { class: 'muted' }, 'District Six · AEMT'), h('div', { class: 'spacer' }),
        pending ? h('span', { class: 'tag hp' }, `${pending} result(s) waiting to send`) : null,
        h('button', { onclick: renderSettings }, 'Settings')),
      h('p', { class: 'muted', id: 'cachestat' }, cacheText()),
      h('h3', {}, 'Lab'), chips(['', ...labs], 'lab', v => v || 'All labs'),
      h('h3', {}, 'Type'), chips(['', 'M', 'T', 'P', 'OB'], 'series', v => v ? SERIES[v] : 'All'),
      h('div', { class: 'bar', style: 'margin:10px 0' }, q), list));
    draw();
  }
  function nextLab() {
    const now = Date.now(); let best = '';
    for (const l of DATA.labs) { const d = Date.parse(l.replace(/^\w+ /, '').replace(/ Lab:.*$/, '')); if (d && d + 864e5 >= now) { best = labShort(l); break; } }
    return best;
  }

  // ---------- settings ----------
  function renderSettings() {
    app.innerHTML = '';
    const ev = h('input', { value: LS.get('evaluator', ''), placeholder: 'Your name', style: 'width:100%' });
    const gb = h('input', { value: gbUrl(), placeholder: 'Gradebook web app URL', style: 'width:100%' });
    const q = LS.get('queue', []);
    app.append(h('div', { class: 'wrap' },
      h('div', { class: 'bar' }, h('button', { onclick: renderHome }, '‹ Cases'), h('h1', {}, 'Settings')),
      h('div', { class: 'card' }, h('h3', {}, 'Evaluator name (default)'), ev),
      h('div', { class: 'card' }, h('h3', {}, 'Gradebook'), gb, h('p', { class: 'muted' }, `${q.length} result(s) waiting to send.`),
        h('button', { onclick: async () => { await flushQueue(); renderSettings(); } }, 'Send waiting results now')),
      h('div', { class: 'card' }, h('h3', {}, 'Offline'), h('p', { id: 'cachestat' }, cacheText() || 'Not started'),
        h('button', { onclick: () => { cacheMedia(); toast('Saving images for offline use'); } }, 'Save all images on this iPad')),
      h('div', { class: 'card' }, h('h3', {}, 'Security'),
        h('button', { onclick: () => { LS.del('pin'); DATA = null; renderLock(); } }, 'Lock and forget PIN on this iPad')),
      h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => { LS.set('evaluator', ev.value.trim()); LS.set('gburl', gb.value.trim()); loadRoster(); toast('Saved'); renderHome(); } }, 'Save'))));
  }

  // ---------- generic content renderers ----------
  const HEAD = {
    scene: ['Item', 'Finding', 'Expected'], primary: ['Item', 'Finding (give when assessed)', 'Meaning'],
    opqrst: ['', 'Question', 'Answer'], sample: ['', 'Question', 'Answer', 'Note'], pe: ['Area', 'Finding (give when examined)', 'Meaning'],
    vitals: ['Vital', 'Initial', 'After correct care'], treatment: ['Action', 'Detail', 'VT ref'],
    progression: ['Time', 'Expected actions', 'Findings', 'Show', 'Instructor cue'], branches: ['If the team...', 'Then'],
    worse: ['Vital', 'Worsened'], handoff: ['Item', 'Report'], debrief: ['Question', 'Key point'], facts: ['Item', ''],
    vt_treatment: ['Level', 'Standing order'], differentials: ['Consider', 'Why / why not'],
  };
  function table(rows, head) {
    if (!rows || !rows.length) return null;
    return h('table', {}, head ? h('tr', {}, head.map(x => h('th', {}, x))) : null,
      rows.map(r => h('tr', {}, (Array.isArray(r) ? r : [r]).map((c, i) => h('td', { class: i === 0 && r.length > 2 ? 'k' : '' }, typeof c === 'object' ? JSON.stringify(c) : String(c))))));
  }
  function val(v, key) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'string' || typeof v === 'number') return h('p', {}, String(v));
    if (Array.isArray(v)) {
      if (!v.length) return null;
      if (Array.isArray(v[0])) return table(v, HEAD[key]);
      return h('ul', {}, v.map(x => h('li', {}, typeof x === 'string' ? x : JSON.stringify(x))));
    }
    return h('div', {}, Object.entries(v).map(([k, x]) => [h('h3', {}, k.replace(/_/g, ' ')), val(x, k)]));
  }
  const block = (title, v, key) => (v === null || v === undefined || (Array.isArray(v) && !v.length)) ? null : h('div', { class: 'card' }, title ? h('h2', {}, title) : null, val(v, key));

  // ---------- setup ----------
  const ageGroup = c => { const a = parseFloat(c.age); if (isNaN(a)) return /month|day|newborn|infant/i.test(String(c.age)) ? 'Pediatric' : 'Adult'; return a < 18 ? 'Pediatric' : (a >= 65 ? 'Geriatric' : 'Adult'); };
  function renderSetup(c) {
    app.innerHTML = '';
    const roster = LS.get('roster', []);
    const dl = h('datalist', { id: 'rosterlist' }, roster.map(r => h('option', { value: r.name || r })));
    const ev = h('input', { value: LS.get('evaluator', ''), placeholder: 'Evaluator name', style: 'width:100%' });
    const rows = h('div', {});
    const addRow = (name = '', leader = false) => {
      const inp = h('input', { list: 'rosterlist', value: name, placeholder: 'Student name' });
      const rad = h('input', { type: 'radio', name: 'leader', checked: leader });
      rows.append(h('div', { class: 'row' }, inp, h('label', {}, rad, 'Team Leader'), h('button', { class: 'ghost', onclick: e => e.target.closest('.row').remove() }, '✕')));
    };
    addRow('', true); addRow(); addRow();
    const start = () => {
      const team = [...rows.querySelectorAll('.row')].map(r => ({ name: r.querySelector('input[list]').value.trim(), leader: r.querySelector('input[type=radio]').checked })).filter(x => x.name);
      if (!team.length) return toast('Add at least one student');
      if (!team.some(x => x.leader)) team[0].leader = true;
      LS.set('evaluator', ev.value.trim());
      run = { id: 'r' + Date.now().toString(36), caseId: c.id, evaluator: ev.value.trim(), team, startedAt: null, elapsed: 0, running: false, scores: {}, cf: {}, notes: '', mon: null, sec: 'dispatch', cprOn: true };
      saveRun(); renderRun();
    };
    app.append(h('div', { class: 'wrap' },
      h('div', { class: 'bar' }, h('button', { onclick: renderHome }, '‹ Cases'), h('h1', {}, `${c.id}  ${c.title}`)),
      h('p', { class: 'muted' }, [c.acuity, c.age ? `${c.age} y ${c.sex || ''}` : '', c.wt ? `${c.wt} kg` : '', c.minutes ? `${c.minutes} min + ${c.debrief_min || 10} min debrief` : '', labShort(c.lab)].filter(Boolean).join(' · ')),
      h('div', { class: 'card team' }, h('h2', {}, 'Team'), dl, rows, h('div', { class: 'bar' }, h('button', { onclick: () => addRow() }, '+ Add student')),
        h('h3', {}, 'Evaluator'), ev,
        h('div', { class: 'bar', style: 'margin-top:12px' }, h('div', { class: 'spacer' }), h('button', { class: 'primary', onclick: start }, 'Begin scenario'))),
      block('Instructor summary', c.instructor_summary), block('Objectives', c.objectives), block('Setup', c.setup), block('Simulated patient brief', c.sim_patient), block('Teaching points', c.teaching_points)));
  }

  // ---------- run ----------
  const SECTIONS = [['brief', 'Brief'], ['dispatch', 'Dispatch'], ['scene', 'Scene'], ['primary', 'Primary'], ['history', 'History'], ['exam', 'Exam'], ['vitals', 'Vitals & monitor'], ['treatment', 'Treatment'], ['reassess', 'Reassess'], ['report', 'Report'], ['debrief', 'Debrief']];
  const SLOT = { scene: 'scene', primary: 'primary', pe: 'exam', vitals: 'vitals', reassess: 'reassess', progression: 'treatment' };
  let clockT = null;
  const curCase = () => DATA.cases.find(c => c.id === run.caseId);
  const elapsed = () => run.elapsed + (run.running && run.startedAt ? (Date.now() - run.startedAt) / 1000 : 0);
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  function scoreOf(c) {
    let pts = 0; const secs = {}; DATA.sections.forEach(s => secs[s] = { got: 0, max: 0 });
    c.rubric.forEach((r, i) => { const f = run.scores[i] || 0; pts += r.pts * f; secs[r.sec].got += r.pts * f; secs[r.sec].max += r.pts; });
    const critMissed = c.rubric.map((r, i) => (r.crit && (run.scores[i] || 0) < 1) ? r.item.replace(/^CRITICAL:\s*/i, '') : null).filter(Boolean);
    const critMarked = Object.keys(run.cf).filter(k => run.cf[k]).map(k => allCF(c)[Number(k)]);
    const crit = [...critMarked, ...critMissed];
    const pct = Math.round(pts * 10) / 10;
    return { pts, pct, secs, critMarked, critMissed, crit, pass: pct >= 85 && !crit.length };
  }
  const allCF = c => [...(c.critical || []), ...DATA.universal_critical];

  function renderRun() {
    const c = curCase();
    app.innerHTML = '';
    const clock = h('span', { class: 'clock' }, fmt(elapsed()));
    const score = h('span', { class: 'score' }, '');
    const startBtn = h('button', { onclick: () => { if (run.running) { run.elapsed = elapsed(); run.running = false; } else { run.startedAt = Date.now(); run.running = true; } saveRun(); updTop(); } }, '');
    const updTop = () => {
      clock.textContent = fmt(elapsed());
      const s = scoreOf(c); score.textContent = `${s.pct}%`; score.className = 'score' + (s.critMarked.length ? ' fail' : (s.pct >= 85 ? ' pass' : ''));
      startBtn.textContent = run.running ? 'Pause' : (run.elapsed ? 'Resume' : 'Start');
      startBtn.className = run.running ? '' : 'primary';
    };
    clearInterval(clockT); clockT = setInterval(() => { clock.textContent = fmt(elapsed()); }, 500);
    const main = h('div', { class: 'main' });
    const side = h('div', { class: 'side' });
    const tabs = h('div', { class: 'tabs' });
    const top = h('div', { class: 'top' },
      h('button', { onclick: () => { if (confirmLeave()) { run = null; saveRun(); renderHome(); } } }, '‹'),
      h('b', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:38vw' }, `${c.id} ${c.title}`),
      h('div', { class: 'spacer' }), clock, startBtn, score,
      h('button', { class: 'danger', onclick: () => { run.elapsed = elapsed(); run.running = false; saveRun(); renderResults(); } }, 'Stop'));
    const drawSec = () => {
      tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === run.sec));
      main.innerHTML = ''; main.append(...sectionContent(c, run.sec)); main.scrollTop = 0;
    };
    SECTIONS.forEach(([k, n]) => tabs.append(h('button', { 'data-k': k, onclick: () => { run.sec = k; saveRun(); drawSec(); } }, n)));
    app.append(h('div', { class: 'run' }, top, main, side, tabs));
    drawSide(c, side, updTop); drawSec(); updTop();
  }
  const confirmLeave = () => window.confirm('Leave this scenario? The score so far will be discarded.');

  function showButtons(c, slot) {
    const items = c.media.filter(m => (SLOT[m.slot] || 'vitals') === slot && m.kind !== 'monitor');
    if (!items.length) return null;
    return h('div', { class: 'show' }, items.map(m => h('button', { onclick: () => showImage(m) }, `Show student: ${m.label}`, m.when ? h('span', { class: 'w' }, m.when) : null)));
  }
  function monitorButtons(c, slot) {
    const mons = c.media.filter(m => m.kind === 'monitor' && (slot === 'all' || (SLOT[m.slot] || 'vitals') === slot));
    if (!mons.length) return null;
    return h('div', {}, h('div', { class: 'show' }, mons.map(m => h('button', { class: 'mon', onclick: () => showMonitor(c, m) },
      `Monitor: ${m.label}`, h('span', { class: 'w' }, monSummary(m.mon) + (m.mon.note ? ` · ${m.mon.note}` : ''))))),
      mons.some(m => m.mon.cpr) ? h('label', { class: 'cf', style: 'max-width:420px' }, h('input', { type: 'checkbox', checked: run.cprOn, onchange: e => { run.cprOn = e.target.checked; saveRun(); if (MON) MON.cprOn = run.cprOn; } }), 'CPR artifact on the monitor (untick for a rhythm check pause)') : null);
  }
  const monSummary = p => `${p.kind === 'sinus' ? 'Sinus' : p.kind.toUpperCase()} ${p.kind === 'vf' || p.kind === 'asystole' ? '' : p.hr} · SpO2 ${p.spo2 ?? '--'} · ${p.nibp} · EtCO2 ${p.etco2}`;
  const cueBox = (txt) => txt ? h('div', { class: 'cue' }, txt) : null;
  const imagesFor = (c, slot) => c.media.filter(m => (SLOT[m.slot] || 'vitals') === slot && m.caption).map(m => cueBox(`${m.label}: ${m.caption}`));

  function sectionContent(c, k) {
    const out = [];
    if (k === 'brief') out.push(block('Instructor summary', c.instructor_summary), block('Simulated patient', c.sim_patient), block('Setup', c.setup), block('Objectives', c.objectives));
    if (k === 'dispatch') out.push(h('div', { class: 'card' }, h('h2', {}, 'Read aloud'), h('div', { class: 'say' }, c.dispatch && c.dispatch.text), table(c.dispatch && c.dispatch.facts, null)));
    if (k === 'scene') out.push(showButtons(c, 'scene'), ...imagesFor(c, 'scene'), block('Scene size-up', c.scene, 'scene'));
    if (k === 'primary') out.push(showButtons(c, 'primary'), ...imagesFor(c, 'primary'), block('Primary assessment', c.primary, 'primary'));
    if (k === 'history') out.push(block('OPQRST', c.opqrst, 'opqrst'), block('SAMPLE', c.sample, 'sample'), block('History notes', c.hpi_narrative));
    if (k === 'exam') out.push(showButtons(c, 'exam'), ...imagesFor(c, 'exam'), block('Physical exam', c.pe, 'pe'));
    if (k === 'vitals') out.push(monitorButtons(c, 'all'), showButtons(c, 'vitals'), block('Vital signs', c.vitals, 'vitals'), c.vitals_note ? cueBox(c.vitals_note) : null, ...imagesFor(c, 'vitals'));
    if (k === 'treatment') out.push(showButtons(c, 'treatment'), block('Treatment progression', c.progression, 'progression'), block('If the team... (branches)', c.branches, 'branches'), block('Expected treatment', c.treatment, 'treatment'), block('Math', c.math), block('VT standing orders', c.vt_treatment, 'vt_treatment'), c.not_carried ? cueBox(c.not_carried) : null);
    if (k === 'reassess') out.push(monitorButtons(c, 'reassess'), showButtons(c, 'reassess'), ...imagesFor(c, 'reassess'), block('Reassessment', c.reassess && { interval: c.reassess.interval, items: c.reassess.items }), block('Worsened values (give if care is wrong or late)', c.reassess && c.reassess.worse, 'worse'));
    if (k === 'report') out.push(block('Model radio report', c.report && c.report.radio), block('Handoff', c.report && c.report.handoff, 'handoff'), block('Impression', c.impression && c.impression.primary), block('Differentials', c.impression && c.impression.differentials, 'differentials'));
    if (k === 'debrief') out.push(block('Debrief questions', c.debrief, 'debrief'), block('Scenario-specific expectations', c.specific), block('Teaching points', c.teaching_points));
    return out.filter(Boolean);
  }

  function drawSide(c, side, updTop) {
    side.innerHTML = '';
    side.append(h('div', { class: 'muted', style: 'font-size:13px' }, 'Tap = full points · ½ = half · red edge = critical'));
    const bySec = {};
    c.rubric.forEach((r, i) => (bySec[r.sec] = bySec[r.sec] || []).push([r, i]));
    for (const sec of DATA.sections) {
      if (!bySec[sec]) continue;
      const head = h('div', { class: 'secname' }, h('span', {}, sec), h('span', { class: 'sub' }, ''));
      side.append(head);
      const upd = () => { const s = scoreOf(c).secs[sec]; head.lastChild.textContent = `${s.got}/${s.max}`; };
      for (const [r, i] of bySec[sec]) {
        const it = h('button', { class: 'it' + (r.crit ? ' crit' : '') }, h('span', { class: 'pts' }, r.pts), r.item.replace(/^CRITICAL:\s*/i, ''));
        const half = r.crit ? null : h('button', { class: 'hf' }, '½');
        const paint = () => { const v = run.scores[i] || 0; it.classList.toggle('on', v === 1); it.classList.toggle('half', v === 0.5); };
        it.onclick = () => { run.scores[i] = (run.scores[i] === 1) ? 0 : 1; saveRun(); paint(); upd(); updTop(); };
        if (half) half.onclick = () => { run.scores[i] = (run.scores[i] === 0.5) ? 0 : 0.5; saveRun(); paint(); upd(); updTop(); };
        paint();
        side.append(h('div', { class: 'rb' }, it, half));
      }
      upd();
    }
    const cfs = allCF(c);
    const det = h('details', { style: 'margin-top:16px' }, h('summary', { style: 'font-weight:700;color:var(--bad);padding:8px 0' }, 'Critical fails (tap if it happens)'));
    cfs.forEach((t, i) => {
      const box = h('input', { type: 'checkbox', checked: !!run.cf[i] });
      const row = h('label', { class: 'cf' + (run.cf[i] ? ' on' : '') }, box, h('span', {}, t, i < (c.critical || []).length ? '' : h('span', { class: 'muted' }, ' (universal)')));
      box.onchange = () => { run.cf[i] = box.checked; row.classList.toggle('on', box.checked); saveRun(); updTop(); };
      det.append(row);
    });
    if (Object.values(run.cf).some(Boolean)) det.open = true;
    side.append(det);
    const notes = h('textarea', { placeholder: 'Evaluator notes (optional)' }, run.notes || '');
    notes.oninput = () => { run.notes = notes.value; saveRun(); };
    side.append(h('h3', {}, 'Notes'), notes);
  }

  // ---------- student view ----------
  let MON = null;
  const stu = $('#student'), stuImg = $('#stuImg'), canvas = $('#mon');
  function openStudent() { stu.hidden = false; if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { }); }
  function closeStudent() { stu.hidden = true; stopMonitor(); if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { }); }
  function stopMonitor() { if (MON) MON.stop(); }
  function showImage(m) { stopMonitor(); canvas.style.display = 'none'; stuImg.style.display = 'block'; stuImg.src = m.src; openStudent(); }
  function showMonitor(c, m) {
    stuImg.style.display = 'none'; canvas.style.display = 'block';
    if (!MON) MON = new window.LiveMonitor(canvas);
    const first = !run.mon;
    MON.cprOn = run.cprOn;
    MON.set(m.mon, first || (MON.state && MON.state.kind !== m.mon.kind && (m.mon.kind === 'vf' || m.mon.kind === 'asystole' || m.mon.kind === 'vt')));
    run.mon = m.label; saveRun();
    openStudent(); requestAnimationFrame(() => { MON.resize(); MON.start(); });
  }
  stu.addEventListener('touchstart', e => { if (e.touches.length >= 2) { e.preventDefault(); closeStudent(); } }, { passive: false });
  stu.addEventListener('dblclick', closeStudent);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !stu.hidden) closeStudent(); });
  window.addEventListener('resize', () => { if (MON && !stu.hidden) MON.resize(); });

  // ---------- results ----------
  const color = pct => pct >= 85 ? 'green' : (pct >= 70 ? 'yellow' : 'red');
  function emceParts(c, s) {
    const leader = run.team.find(t => t.leader) || run.team[0];
    const members = run.team.filter(t => t !== leader);
    const skills = (c.emce || []).filter(x => !/^team (leader|members?)$/i.test(x));
    const secPct = names => { let g = 0, m = 0; names.forEach(n => { g += s.secs[n].got; m += s.secs[n].max; }); return m ? Math.round(g / m * 100) : null; };
    const asmt = secPct(['Scene Size-Up', 'Primary', 'History', 'Secondary', 'Monitoring', 'Reassess']);
    const tx = secPct(['Treatment', 'Transport']);
    const mgmt = s.crit.length ? 0 : s.pct;
    const topic = c.title.split('/')[0].trim();
    const missed = c.rubric.map((r, i) => (run.scores[i] || 0) < 1 ? `${r.item.replace(/^CRITICAL:\s*/i, '')} (${(run.scores[i] || 0) * r.pts}/${r.pts})` : null).filter(Boolean);
    const narrative = [
      `District Six lab scenario ${c.level} ${c.id}: ${c.title}. ${labShort(c.lab) ? 'Lab ' + labShort(c.lab) + '. ' : ''}Evaluator: ${run.evaluator || '-'}. Time ${fmt(run.elapsed)}.`,
      `Team Leader: ${leader.name}. Team Members: ${members.map(m => m.name).join(', ') || 'none'}.`,
      `Patient: ${[c.age ? c.age + ' y' : '', c.sex || ''].join(' ').trim()}. ${c.dispatch && c.dispatch.text ? 'Dispatch: ' + c.dispatch.text : ''}`,
      `Score ${s.pct}/100 (${s.pct}%). Result: ${s.pass ? 'PASS' : 'FAIL'} (85% and no critical fail required).`,
      `Critical fails: ${s.crit.length ? s.crit.join('; ') : 'none'}.`,
      `Section scores: ${DATA.sections.filter(n => s.secs[n].max).map(n => `${n} ${s.secs[n].got}/${s.secs[n].max}`).join(', ')}.`,
      missed.length ? `Items missed or partial: ${missed.join('; ')}.` : 'All rubric items met.',
      run.notes ? `Evaluator notes: ${run.notes}` : '',
    ].filter(Boolean).join('\n');
    const rate = n => { const x = s.secs[n]; if (!x.max) return 'Not applicable'; const p = x.got / x.max * 100; return p >= 85 ? 'Successful' : (p >= 70 ? 'Not yet competent' : 'Unsuccessful'); };
    const ratings = DATA.sections.map(n => `${n}: ${rate(n)}`);
    const secPts = DATA.sections.filter(n => s.secs[n].max).map(n => `${n} ${s.secs[n].got}/${s.secs[n].max}`).join(', ');
    const form = ['RATINGS (tap in EMCE):', ...ratings, '', 'TEXT FIELDS:', `Scenario: ${c.level} ${c.id} ${c.title}`, `Team: Leader ${leader.name}; Members ${members.map(m => m.name).join(', ') || 'none'}`, `Section points: ${secPts}`, `Total: ${s.pct}% - ${s.pass ? 'PASS' : 'FAIL'}`, `Critical fail: ${s.crit.length ? s.crit.join('; ') : 'NONE'}`, `Comments: ${run.notes || ''}`].join('\n');
    return { leader, members, skills, asmt, tx, mgmt, topic, narrative, form, missed };
  }
  async function copy(txt) { try { await navigator.clipboard.writeText(txt); toast('Copied'); } catch (e) { toast('Copy failed: press and hold the text to copy'); } }
  function renderResults() {
    clearInterval(clockT); stopMonitor();
    const c = curCase(); const s = scoreOf(c); const e = emceParts(c, s);
    app.innerHTML = '';
    const side = h('div', { class: 'card' });
    const rerender = () => renderResults();
    const submitted = run.submitted;
    const submit = async () => {
      const payload = { type: 'run', runId: run.id, date: new Date().toISOString(), lab: labShort(c.lab), caseId: `${c.level} ${c.id}`, title: c.title, evaluator: run.evaluator,
        students: run.team.map(t => ({ name: t.name, role: t.leader ? 'Team Leader' : 'Team Member' })), pct: s.pct, pass: s.pass, crit: s.crit,
        sections: Object.fromEntries(DATA.sections.map(n => [n, s.secs[n].got + '/' + s.secs[n].max])),
        items: c.rubric.map((r, i) => ({ item: r.item, pts: r.pts, got: (run.scores[i] || 0) * r.pts, crit: r.crit })), notes: run.notes, seconds: Math.round(run.elapsed), skills: e.skills, narrative: e.narrative };
      try { await post(payload); toast('Saved to the gradebook'); }
      catch (err) { const q = LS.get('queue', []); q.push(payload); LS.set('queue', q); toast('No connection to the gradebook: saved on this iPad and will send later', 3500); }
      run.submitted = true; saveRun(); rerender();
    };
    app.append(h('div', { class: 'wrap' },
      h('div', { class: 'bar' }, h('button', { onclick: () => { renderRun(); } }, '‹ Back to scenario'), h('h1', {}, `${c.id} ${c.title}`), h('div', { class: 'spacer' }),
        submitted ? h('button', { class: 'primary', onclick: () => { run = null; saveRun(); renderHome(); } }, 'Done · next scenario') : h('button', { class: 'primary', onclick: submit }, 'Save to gradebook')),
      h('div', { class: 'card' }, h('div', { class: 'bar' }, h('span', { style: 'font-size:34px;font-weight:800' }, `${s.pct}%`), h('span', { class: 'pill ' + (s.pass ? 'pass' : 'fail') }, s.pass ? 'PASS' : 'FAIL'), h('span', { class: 'muted' }, `Time ${fmt(run.elapsed)} · Pass = 85% and no critical fail`)),
        s.crit.length ? h('div', { class: 'cue', style: 'background:var(--crit);border-color:var(--bad)' }, h('b', {}, 'Critical fails: '), s.crit.join('; ')) : null,
        e.missed.length ? h('details', {}, h('summary', {}, `${e.missed.length} item(s) missed or partial`), h('ul', {}, e.missed.map(x => h('li', {}, x)))) : null),
      h('div', { class: 'card emce' }, h('h2', {}, 'Enter in EMCE (Sim Session)'),
        h('table', {},
          h('tr', {}, h('td', {}, 'Cohort / Topic'), h('td', {}, `${c.level} cohort · Simulation Topic: ${e.topic}`)),
          h('tr', {}, h('td', {}, 'Age group · Contact'), h('td', {}, `${ageGroup(c)} · ALS`)),
          h('tr', {}, h('td', {}, 'Team Leader'), h('td', {}, `${e.leader.name} → skills: Team Leader, ${e.skills.join(', ')}`)),
          h('tr', {}, h('td', {}, 'Team Members'), h('td', {}, e.members.length ? e.members.map(m => m.name).join(', ') + ` → skills: Team Member, ${e.skills.join(', ')}` : 'none')),
          h('tr', {}, h('td', {}, 'Learning objectives'), h('td', {}, h('span', { class: 'dot ' + color(e.asmt) }), `Assessment (${e.asmt}%)  `, h('span', { class: 'dot ' + color(e.tx) }), `Treatment (${e.tx}%)  `, h('span', { class: 'dot ' + color(e.mgmt) }), 'Management')),
          h('tr', {}, h('td', {}, 'District Six Companion Form'), h('td', {}, h('div', { class: 'copy' }, e.form), h('button', { onclick: () => copy(e.form) }, 'Copy form values'))),
          h('tr', {}, h('td', {}, 'Narrative'), h('td', {}, h('div', { class: 'copy' }, e.narrative), h('button', { onclick: () => copy(e.narrative) }, 'Copy narrative'))))),
      h('div', { class: 'card' }, h('h2', {}, 'Debrief'), table(c.debrief, HEAD.debrief)),
      h('div', { class: 'card' }, h('h2', {}, 'Adjust scoring'), side)));
    drawSide(c, side, rerender);
  }

  // ---------- boot ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  const pin = LS.get('pin', null);
  if (pin) decrypt(pin).then(d => { DATA = d; afterUnlock(); }).catch(() => renderLock()); else renderLock();
})();
