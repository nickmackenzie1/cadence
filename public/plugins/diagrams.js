/* Diagrams (user, 2026-12-01, after looking at ZenNotes' diagram handling: "1-3").
   1. Diagrams drawn from your own data with Mermaid: a client's or project's timeline (Gantt) and map (mind map), and
      your week as a timeline (Insights → Diagrams). Nobody writes diagram code; this writes it from your tasks.
   2. Notes get light formatting (bold, lists, links, headings), and a ```mermaid block in task or meeting notes draws.
   3. Every diagram sits in a box with zoom, pan, fit and Expand, and takes its colours from the theme you're in,
      redrawing when the theme changes.
   Mermaid (MIT, vendor/mermaid) is the module build: it loads only when a diagram is first shown, and then only the
   pieces that kind of diagram needs. strict security: no script, no links or clicks from inside a diagram. */
(() => {
  const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- the engine: Mermaid, loaded once, coloured from the theme ---------------- */
  let mm = null, seq = 0;
  const load = () => mm || (mm = import(new URL('vendor/mermaid/mermaid.esm.min.mjs', document.baseURI).href).then(m => m.default).catch(e => { mm = null; throw e; }));
  // a theme colour as plain rgb(): themes write colours as var(), color-mix() and so on, which Mermaid can't read
  const probe = (() => { let c = null; return v => {
    if (!c) { c = document.createElement('canvas'); c.width = c.height = 1; }
    const el = document.createElement('span'); el.style.cssText = `position:absolute;visibility:hidden;color:${v}`; document.body.appendChild(el);
    const col = getComputedStyle(el).color; el.remove();
    const g = c.getContext('2d', { willReadFrequently: true }); g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = col; g.fillRect(0, 0, 1, 1);
    const [r, gg, b, a] = g.getImageData(0, 0, 1, 1).data;
    return a < 10 ? null : '#' + [r, gg, b].map(x => x.toString(16).padStart(2, '0')).join('');
  }; })();
  const luma = hex => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  function palette() {
    const pick = (v, fb) => probe(`var(${v}, ${fb})`) || fb;
    const bg = pick('--panel', '#ffffff'), text = pick('--text', '#1d1d1f'), muted = pick('--muted', '#6b6b6b'), line = pick('--line', '#d0d0d0'), accent = pick('--accent', '#3b6fd8'), client = pick('--client', '#d99a2b'), page = pick('--bg', bg);
    const dark = luma(bg.length === 7 ? bg : '#ffffff') < 0.5;
    const soft = probe(`color-mix(in srgb, ${accent} 18%, ${bg})`) || bg, soft2 = probe(`color-mix(in srgb, ${client} 22%, ${bg})`) || bg, soft3 = probe(`color-mix(in srgb, ${text} 8%, ${bg})`) || bg;
    const font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
    return { bg, page, text, muted, line, accent, client, soft, soft2, soft3, dark, font };
  }
  const themeKey = () => { const p = palette(); return [document.documentElement.dataset.skin || '', p.bg, p.text, p.accent, p.client, p.line, p.font].join('|'); };
  function configure(m, p) {
    m.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'base', fontFamily: p.font, darkMode: p.dark,
      themeVariables: {
        darkMode: p.dark, background: p.bg, fontFamily: p.font, fontSize: '14px',
        primaryColor: p.soft, primaryTextColor: p.text, primaryBorderColor: p.accent, lineColor: p.muted, textColor: p.text,
        secondaryColor: p.soft2, secondaryTextColor: p.text, secondaryBorderColor: p.client, tertiaryColor: p.soft3, tertiaryTextColor: p.text, tertiaryBorderColor: p.line,
        mainBkg: p.soft, nodeBorder: p.accent, clusterBkg: p.soft3, clusterBorder: p.line, titleColor: p.text, edgeLabelBackground: p.bg, noteBkgColor: p.soft2, noteTextColor: p.text, noteBorderColor: p.client,
        // Gantt: calm, no alarming red; what's done fades, what's due soon carries the accent
        sectionBkgColor: p.soft3, altSectionBkgColor: p.bg, sectionBkgColor2: p.soft3, taskBkgColor: p.soft, taskBorderColor: p.accent, taskTextColor: p.text, taskTextLightColor: p.text,
        taskTextOutsideColor: p.text, taskTextDarkColor: p.text, activeTaskBkgColor: p.accent, activeTaskBorderColor: p.accent, doneTaskBkgColor: p.soft3, doneTaskBorderColor: p.line,
        critBkgColor: p.soft2, critBorderColor: p.client, gridColor: p.line, todayLineColor: p.client, excludeBkgColor: p.soft3,
        // the timeline and mind map take their own colour scale: the accent first, then gentle variations on it
        cScale0: p.accent, cScale1: p.client, cScale2: p.soft, cScale3: p.soft2, cScale4: p.soft3, cScale5: p.accent, cScale6: p.client, cScale7: p.soft,
        cScaleLabel0: luma(p.accent) > 0.6 ? '#111111' : '#ffffff', cScaleLabel1: luma(p.client) > 0.6 ? '#111111' : '#ffffff', cScaleLabel2: p.text, cScaleLabel3: p.text, cScaleLabel4: p.text,
      },
      gantt: { barHeight: 22, barGap: 6, topPadding: 44, leftPadding: 120, fontSize: 12, sectionFontSize: 12, numberSectionStyles: 2, axisFormat: '%b %d', todayMarker: 'stroke-width:2px;stroke-dasharray:4 3' },
      timeline: { disableMulticolor: false, padding: 8 },
      flowchart: { htmlLabels: false, curve: 'basis' }, mindmap: { padding: 12 },
    });
  }
  // a diagram's picture, kept per source and theme so redraws (live sync every few seconds) don't redo the work
  const made = new Map();
  let lastKey = '';
  async function svgOf(src) {
    const m = await load(), key = themeKey();
    if (key !== lastKey) { configure(m, palette()); lastKey = key; }
    const k = key + '\n' + src;
    if (made.has(k)) return made.get(k);
    const id = 'dg' + (++seq).toString(36);
    let out;
    try { out = (await m.render(id, src)).svg; }
    catch (e) { document.getElementById('d' + id) && document.getElementById('d' + id).remove(); throw e; }
    made.set(k, out); if (made.size > 60) made.delete(made.keys().next().value);
    return out;
  }

  /* ---------------- the diagram box: zoom, pan, fit, Expand ---------------- */
  const Z = { min: 0.25, max: 4, step: 0.2, pad: 28 };
  const clamp = z => Math.min(Z.max, Math.max(Z.min, Number.isFinite(z) ? z : 1));
  let apiRef = null;
  const ic = n => apiRef ? apiRef.ui.icon(n) : '';
  // put a diagram in el. opts: title, big (the Expand view: the wheel zooms), tall (a minimum height)
  function mount(el, src, opts = {}) {
    el.classList.add('dg-box'); if (opts.big) el.classList.add('dg-big');
    el.dataset.dgSrc = src;
    el.innerHTML = `<div class="dg-bar" role="toolbar" aria-label="Diagram">${opts.title ? `<span class="dg-t">${E(opts.title)}</span>` : ''}
      <button class="dg-b" data-dg="out" title="Zoom out" aria-label="Zoom out">${ic('zoom-out')}</button><span class="dg-z" aria-live="polite">100%</span>
      <button class="dg-b" data-dg="in" title="Zoom in" aria-label="Zoom in">${ic('zoom-in')}</button><button class="dg-b" data-dg="fit" title="Fit to the box" aria-label="Fit to the box">${ic('scan')}</button>
      ${opts.big ? '' : `<button class="dg-b" data-dg="big" title="Open in a larger view" aria-label="Open in a larger view">${ic('maximize-2')}<span>Expand</span></button>`}</div>
      <div class="dg-surf" tabindex="0" aria-label="${E(opts.title || 'Diagram')}. Drag to move it around."><div class="dg-pan"><p class="dg-wait">Drawing…</p></div></div>`;
    const surf = el.querySelector('.dg-surf'), pan = el.querySelector('.dg-pan'), zl = el.querySelector('.dg-z');
    let z = 1, x = 0, y = 0, w = 0, h = 0;
    const put = () => { pan.style.transform = `translate(${x}px,${y}px) scale(${z})`; zl.textContent = Math.round(z * 100) + '%'; };
    // fit: the whole diagram in the box. In a page it never goes below 70% (still readable): a wide one starts at its
    // left end and you drag along it; in the large view it fits whatever the size
    const fit = () => { if (!w) return; const r = surf.getBoundingClientRect();
      z = clamp(Math.min((r.width - Z.pad * 2) / w, (r.height - Z.pad * 2) / h, opts.big ? Z.max : 1.4)); if (!opts.big) z = Math.max(z, 0.7);
      x = w * z + Z.pad * 2 > r.width ? Z.pad : (r.width - w * z) / 2; y = h * z + Z.pad * 2 > r.height ? Z.pad : (r.height - h * z) / 2; put(); };
    // zoom around a point (the pointer, or the middle)
    const zoomTo = (nz, px, py) => { const r = surf.getBoundingClientRect(); px ??= r.width / 2; py ??= r.height / 2; nz = clamp(nz); x = px - (px - x) * (nz / z); y = py - (py - y) * (nz / z); z = nz; put(); };
    el.querySelector('.dg-bar').onclick = e => { const b = e.target.closest('[data-dg]'); if (!b) return;
      const a = b.dataset.dg; if (a === 'in') zoomTo(z + Z.step); else if (a === 'out') zoomTo(z - Z.step); else if (a === 'fit') fit(); else if (a === 'big') expand(src, opts.title); };
    // the wheel zooms in the large view; in a page it scrolls the page, unless ⌘/Ctrl is held (or a trackpad pinch)
    surf.addEventListener('wheel', e => { if (!opts.big && !e.ctrlKey && !e.metaKey) return; e.preventDefault();
      const r = surf.getBoundingClientRect(), f = Math.min(1.1, Math.max(0.9, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015))));
      zoomTo(z * f, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    let drag = null;
    surf.addEventListener('pointerdown', e => { if (e.button) return; drag = { sx: e.clientX, sy: e.clientY, x, y }; surf.setPointerCapture(e.pointerId); surf.classList.add('dragging'); });
    surf.addEventListener('pointermove', e => { if (!drag) return; x = drag.x + e.clientX - drag.sx; y = drag.y + e.clientY - drag.sy; put(); });
    const end = () => { drag = null; surf.classList.remove('dragging'); };
    surf.addEventListener('pointerup', end); surf.addEventListener('pointercancel', end);
    surf.addEventListener('keydown', e => { const k = e.key, s = 40;
      if (k === '+' || k === '=') zoomTo(z + Z.step); else if (k === '-') zoomTo(z - Z.step); else if (k === '0') fit();
      else if (k.startsWith('Arrow')) { x += k === 'ArrowLeft' ? s : k === 'ArrowRight' ? -s : 0; y += k === 'ArrowUp' ? s : k === 'ArrowDown' ? -s : 0; put(); } else return; e.preventDefault(); });
    const draw = () => svgOf(src).then(svg => {
      if (!el.isConnected) return;
      pan.innerHTML = svg; const s = pan.querySelector('svg'); if (!s) return;
      // its natural size, so zoom and fit work in real pixels
      const vb = s.viewBox && s.viewBox.baseVal; w = vb && vb.width ? vb.width : s.getBoundingClientRect().width; h = vb && vb.height ? vb.height : s.getBoundingClientRect().height;
      s.removeAttribute('style'); s.setAttribute('width', w); s.setAttribute('height', h); s.style.width = w + 'px'; s.style.height = h + 'px';
      if (!opts.big && !opts.tall) surf.style.height = Math.min(520, Math.max(160, h * Math.max(0.7, Math.min(1, (surf.clientWidth - Z.pad * 2) / w)) + Z.pad * 2)) + 'px';
      fit();
    }).catch(e => { if (el.isConnected) pan.innerHTML = `<p class="dg-err">This diagram couldn't be drawn${e && e.message ? `: ${E(String(e.message).split('\n')[0].slice(0, 160))}` : ''}.</p>`; });
    el._dgRedraw = draw; draw();
    if (window.ResizeObserver) { let t = 0; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(fit, 80); }).observe(surf); }
    return el;
  }
  function expand(src, title) {
    apiRef.ui.modal(E(title || 'Diagram'), '<div class="dg-host"></div>', '', 'dg-modal');
    const host = document.querySelector('#modal .dg-host'); if (host) mount(host, src, { big: true, title: '' });
  }
  // a new theme: every diagram on screen redraws in its colours
  document.addEventListener('cadence:theme', () => { lastKey = ''; setTimeout(() => document.querySelectorAll('.dg-box').forEach(b => b._dgRedraw && b._dgRedraw()), 60); });

  /* ---------------- diagrams from your data ---------------- */
  // words for Mermaid: no characters that mean something in its languages
  const word = s => String(s || '').replace(/[\r\n]+/g, ' ').replace(/[:;#%{}[\]()<>"`|\\]/g, ' ').replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim().slice(0, 70) || 'Untitled';
  const ymd = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const addDays = (key, n) => { const [Y, M, D] = key.split('-').map(Number); return ymd(new Date(Y, M - 1, D + n).getTime()); };
  const WHO = { me: 'On me', client: 'Waiting on them', dev: 'With dev' };
  // a client's or project's tasks over time: from when each was added to when it's due (or was done)
  function timelineOf(c, api) {
    const t0 = api.util.todayKey(), soon = addDays(t0, 7), monthAgo = Date.now() - 30 * 864e5;
    const all = api.tasks.list(x => x.clientId === c.id && x.dueDate && (!x.done || (x.doneAt && x.doneAt > monthAgo)));
    const undated = api.tasks.list(x => x.clientId === c.id && !x.done && !x.dueDate).length;
    if (!all.length) return { none: true, undated };
    const life = api.space && api.space() === 'life';
    const groups = {}; for (const t of all) (groups[life ? 'Things' : WHO[t.owner] || 'On me'] ||= []).push(t);
    const lines = ['gantt', `  title ${word(c.name)}`, '  dateFormat YYYY-MM-DD', '  axisFormat %b %d', '  todayMarker on'];
    for (const [g, list] of Object.entries(groups)) {
      lines.push(`  section ${word(g)}`);
      for (const t of list.sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
        const end = t.done && t.doneAt ? ymd(t.doneAt) : t.dueDate;
        let start = ymd(t.assignedAt || t.createdAt || Date.now()); if (start >= end) start = addDays(end, -1);
        const tag = t.done ? 'done, ' : (!t.done && t.dueDate <= soon) ? 'active, ' : '';
        lines.push(`  ${word(t.title)} :${tag}${start}, ${end === start ? addDays(start, 1) : end}`);
      }
    }
    return { src: lines.join('\n'), count: all.length, undated };
  }
  // a client's or project's map: who has what, the latest meetings
  function mapOf(c, api) {
    const open = api.tasks.list(x => x.clientId === c.id && !x.done);
    const q = s => `["${word(s).replace(/"/g, "'")}"]`;
    const lines = ['mindmap', `  root((${word(c.name).replace(/[()]/g, '')}))`];
    const branch = (label, list) => { if (!list.length) return; lines.push(`    ${q(label + ' · ' + list.length)}`);
      list.slice(0, 8).forEach(t => lines.push(`      ${q(t.title + (t.dueDate ? ', ' + api.util.fmtDate(t.dueDate) : ''))}`));
      if (list.length > 8) lines.push(`      ${q('and ' + (list.length - 8) + ' more')}`); };
    const life = api.space && api.space() === 'life', t0 = api.util.todayKey();
    if (life) { branch('Now', open.filter(x => !x.dueDate || x.dueDate <= t0)); branch('Later', open.filter(x => x.dueDate && x.dueDate > t0)); }
    else { branch('On me', open.filter(x => x.owner === 'me')); branch('Waiting on them', open.filter(x => x.owner === 'client')); branch('With dev', open.filter(x => x.owner === 'dev')); }
    const mt = (api.meetings ? api.meetings.list().filter(m => m.clientId === c.id) : []).sort((a, b) => b.start - a.start).slice(0, 3);
    if (mt.length) { lines.push(`    ${q('Meetings')}`); mt.forEach(m => lines.push(`      ${q(new Date(m.start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ((m.itemIds || []).length ? ', ' + m.itemIds.length + ' actions' : ''))}`)); }
    if (lines.length === 2) lines.push(`    ${q('Nothing open right now')}`);
    return { src: lines.join('\n') };
  }
  // the next seven days, a day per column
  function weekOf(api) {
    const t0 = api.util.todayKey(), lines = ['timeline', '  title The next seven days'];
    let any = false;
    for (let i = 0; i < 7; i++) {
      const k = addDays(t0, i), d = new Date(k + 'T12:00:00');
      const list = api.tasks.list(x => !x.done && x.dueDate === k).slice(0, 6);
      const day = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'long' });
      lines.push(`  ${word(day)}${list.length ? list.map(t => ' : ' + word(t.title)).join('') : ' : Nothing due'}`);
      if (list.length) any = true;
    }
    return { src: lines.join('\n'), any };
  }

  /* ---------------- notes: light formatting, and ```mermaid blocks drawn ---------------- */
  const inline = s => E(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  const FMT = /```mermaid|^\s*([-*] |\d+\. |#{1,3} )|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:/m;
  const hasFormatting = s => FMT.test(String(s || ''));
  // notes text → HTML; diagram blocks become boxes filled in afterwards (drawBlocks)
  function noteHtml(src) {
    const out = [], lines = String(src || '').replace(/\r/g, '').split('\n');
    let list = null, para = [];
    const flush = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } if (list) { out.push(`</${list}>`); list = null; } };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s*```mermaid\s*$/.test(l)) { flush(); const body = []; i++; while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
        out.push(`<div class="dg-note" data-dg-note="${E(body.join('\n'))}"></div>`); continue; }
      let m;
      if ((m = /^\s*(#{1,3})\s+(.*)$/.exec(l))) { flush(); out.push(`<h4 class="nh${m[1].length}">${inline(m[2])}</h4>`); continue; }
      if ((m = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(l))) { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; }
        const k = /\d/.test(m[1]) ? 'ol' : 'ul'; if (list !== k) { if (list) out.push(`</${list}>`); out.push(`<${k}>`); list = k; } out.push(`<li>${inline(m[2])}</li>`); continue; }
      if (!l.trim()) { flush(); continue; }
      if (list) { out.push(`</${list}>`); list = null; }
      para.push(l);
    }
    flush();
    return out.join('');
  }
  const drawBlocks = root => root.querySelectorAll('.dg-note[data-dg-note]:not(.dg-box)').forEach(b => mount(b, b.dataset.dgNote, { title: 'Diagram' }));
  // a notes box shown as text in a page (the meeting log): formatted, diagrams drawn
  function formatNotes(el) {
    const src = el.dataset.dgRaw ?? el.textContent;
    if (!hasFormatting(src)) return;
    if (el.dataset.dgDone === src) return;
    el.dataset.dgRaw = src; el.dataset.dgDone = src; el.classList.add('dg-md'); el.innerHTML = noteHtml(src); drawBlocks(el);
  }
  // under the notes box of an open task: how the notes look, with their diagrams, once they have any formatting
  function taskPreview(ta) {
    let pv = ta.nextElementSibling && ta.nextElementSibling.classList.contains('dg-pv') ? ta.nextElementSibling : null;
    const v = ta.value;
    if (!hasFormatting(v)) { if (pv) pv.remove(); return; }
    if (!pv) { pv = document.createElement('div'); pv.className = 'dg-pv dg-md'; ta.after(pv); }
    if (pv.dataset.src === v) return;
    pv.dataset.src = v; pv.innerHTML = noteHtml(v); drawBlocks(pv);
  }

  Cadence.registerPlugin({
    id: 'diagrams', name: 'Diagrams', version: '1.0.0', category: 'Productivity', spaces: ['work', 'life'],
    icon: '<rect x="3" y="3" width="7" height="5" rx="1"/><rect x="14" y="16" width="7" height="5" rx="1"/><path d="M6.5 8v4a2 2 0 0 0 2 2H17v2"/>', color: '#5b8def',
    tagline: 'Timelines and maps of your work, and diagrams in your notes',
    description: "A timeline and a map for any client, project or area, your week as a timeline in Insights, and notes with light formatting, where a ```mermaid block draws as a diagram. Diagrams zoom, pan and open large, and take your theme's colours.",
    setup(api) {
      apiRef = api;
      const show = (c, kind) => {
        const r = kind === 'map' ? mapOf(c, api) : timelineOf(c, api);
        if (r.none) return api.ui.toast(r.undated ? `None of ${c.name}'s open tasks have a date yet, so there's no timeline to draw` : `${c.name} has no dated tasks to put on a timeline`);
        expand(r.src, `${c.name}: ${kind === 'map' ? 'map' : 'timeline'}`);
      };
      api.clientActions.add({ id: 'dg-timeline', label: 'Timeline', short: 'Timeline', primary: true, run: c => show(c, 'timeline') });
      api.clientActions.add({ id: 'dg-map', label: 'Map', short: 'Map', primary: true, run: c => show(c, 'map') });
      api.commands.add({ title: 'Show this client as a timeline', icon: 'chart-gantt', run: () => { const r = api.ui.currentRoute(); const c = r.startsWith('client-') && api.clients.get(r.slice(7)); c ? show(c, 'timeline') : api.ui.toast('Open a client, project or area first'); } });
      api.commands.add({ title: 'Show this client as a map', icon: 'network', run: () => { const r = api.ui.currentRoute(); const c = r.startsWith('client-') && api.clients.get(r.slice(7)); c ? show(c, 'map') : api.ui.toast('Open a client, project or area first'); } });

      // Insights → Diagrams: the week, and any client or area as a timeline or map
      api.views.add({ id: 'diagrams', group: 'insights', title: 'Diagrams', icon: 'network', subtitle: 'Your week as a timeline, and a timeline or map of any client', render: el => {
        const cl = api.clients.list().filter(c => c.status !== 'archived');
        const pick = api.storage.get('pick') || {}, cid = cl.some(c => c.id === pick.c) ? pick.c : (cl[0] && cl[0].id), kind = pick.k === 'map' ? 'map' : 'timeline';
        const wk = weekOf(api);
        el.innerHTML = `<div class="dg-view"><section class="dg-sec"><div class="dg-week"></div>${wk.any ? '' : '<p class="muted">Nothing has a date in the next seven days.</p>'}</section>
          ${cl.length ? `<section class="dg-sec"><div class="row dg-pick"><select id="dg-c" aria-label="Which one">${cl.map(c => `<option value="${E(c.id)}" ${c.id === cid ? 'selected' : ''}>${E(c.name)}</option>`).join('')}</select>
            <div class="seg" role="group"><button class="${kind === 'timeline' ? 'on' : ''}" data-k="timeline">${api.ui.icon('chart-gantt')} Timeline</button><button class="${kind === 'map' ? 'on' : ''}" data-k="map">${api.ui.icon('network')} Map</button></div></div>
            <div class="dg-one"></div></section>` : ''}</div>`;
        mount(el.querySelector('.dg-week'), wk.src, { title: 'The next seven days' });
        const one = el.querySelector('.dg-one');
        if (one) {
          const c = api.clients.get(cid), r = kind === 'map' ? mapOf(c, api) : timelineOf(c, api);
          if (r.none) one.innerHTML = `<p class="muted">${E(c.name)} has no dated tasks${r.undated ? ` (${r.undated} without a date)` : ''}, so there's no timeline yet. The map shows everything.</p>`;
          else mount(one, r.src, { title: `${c.name}: ${kind}` });
          el.querySelector('#dg-c').onchange = e => { api.storage.set('pick', { c: e.target.value, k: kind }); api.ui.refresh(); };
          el.querySelectorAll('.dg-pick [data-k]').forEach(b => b.onclick = () => { api.storage.set('pick', { c: cid, k: b.dataset.k }); api.ui.refresh(); });
        }
      } });

      // notes: the meeting log and the open task's notes
      const enhance = () => {
        document.querySelectorAll('#view .mtg .notes').forEach(formatNotes);
        document.querySelectorAll('#view .task.open .te-notes').forEach(ta => { taskPreview(ta); if (!ta._dg) { ta._dg = true; let t = 0; ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => taskPreview(ta), 400); }); } });
      };
      api.on('render', () => requestAnimationFrame(enhance));
      window.CadenceDiagrams = { mount, expand, noteHtml, timelineOf: c => timelineOf(c, api), mapOf: c => mapOf(c, api), weekOf: () => weekOf(api) };

      window.CadenceKit.css('dg-css', `
        .dg-box{border:1px solid var(--line);border-radius:var(--r,10px);background:var(--panel);overflow:hidden;margin:10px 0}
        .dg-bar{display:flex;align-items:center;gap:2px;padding:4px 6px;border-bottom:1px solid var(--line);font-size:12px;color:var(--muted)}
        .dg-bar .dg-t{margin-right:auto;font-weight:600;color:var(--text);padding:0 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .dg-b{display:inline-flex;align-items:center;gap:4px;border:0;background:transparent;color:var(--muted);padding:4px 6px;border-radius:6px;cursor:pointer;font:inherit}
        .dg-b:hover{background:var(--hover);color:var(--text)}.dg-b .lu{width:15px;height:15px}.dg-bar .dg-z{min-width:38px;text-align:center;font-variant-numeric:tabular-nums}
        .dg-bar:not(:has(.dg-t)) .dg-b:first-child{margin-left:auto}
        .dg-surf{position:relative;height:280px;overflow:hidden;cursor:grab;touch-action:none;background:color-mix(in srgb,var(--bg) 40%,var(--panel))}
        .dg-surf.dragging{cursor:grabbing}.dg-surf:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
        .dg-pan{position:absolute;left:0;top:0;transform-origin:0 0}.dg-pan svg{display:block;max-width:none!important}
        .dg-wait,.dg-err{margin:16px;color:var(--muted);font-size:13px}
        .dg-big{border:0;margin:0;height:100%;display:flex;flex-direction:column}.dg-big .dg-surf{flex:1;height:auto}
        .modal.dg-modal{width:min(1280px,96vw);height:90vh;max-height:none;display:flex;flex-direction:column}.modal.dg-modal .modal-b{flex:1;min-height:0;padding:0}
        .modal.dg-modal .dg-host{height:100%}
        .dg-md p{margin:0 0 8px}.dg-md ul,.dg-md ol{margin:0 0 8px;padding-left:20px}.dg-md h4{margin:10px 0 6px;font-size:14px}.dg-md h4.nh1{font-size:16px}
        .dg-md code{font-size:.9em;padding:1px 4px;border-radius:4px;background:var(--hover)}.dg-md a{color:var(--accent)}
        .dg-pv{margin-top:8px;padding:10px 12px;border:1px dashed var(--line);border-radius:var(--r,10px);font-size:14px}
        .dg-view{display:flex;flex-direction:column;gap:18px}.dg-pick{gap:10px;align-items:center;flex-wrap:wrap}.dg-pick select{min-width:200px}
        .dg-view .dg-surf{height:380px}
      `);
    },
  });
})();
