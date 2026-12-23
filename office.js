// The manager's screens.
const TABS = [['live', 'עכשיו במחסן'], ['parcels', 'חבילות'], ['cages', 'כלובים וערים'], ['report', 'דוח יומי'], ['files', 'קבצים והדפסה'], ['team', 'עובדים וחיבורים']];
const hm = (t) => (t ? new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }) : '');
const dayText = (d) => new Date(d + 'T12:00:00').toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const of = (s) => esc(String(s ?? '').replace(/(\d+)\/(\d+)$/, '$1 מתוך $2'));
const many = (n, one, more) => (n === 1 ? one : `${n} ${more}`);
const REASON = { no_cage: 'אין כלוב', not_found: 'לא נמצאה' };
const state = (p) => (p.wrong ? `הונחה בכלוב ${p.wrong}` : { pending: 'טרם הגיעה', lit: 'בדרך לכלוב', in: 'בכלוב', out: 'יצאה', aside: 'בצד, ' + (REASON[p.reason] || '') }[p.status]);
const SRC = { pole: 'זוהתה בעמוד', manual: 'אושרה ידנית', count: 'לפי ספירת העמוד', offline: 'נסרקה בלי אינטרנט' };
const EV = {
  scanned: 'נסרקה', scanned_again: 'חזרה ונסרקה שוב', placed: 'נכנסה לכלוב', wrong_cage: 'הונחה בכלוב לא נכון', wrong_truck: 'נעצרה לפני העמסה שגויה', out: 'יצאה', no_cage: 'אין כלוב לעיר', not_found: 'לא נמצאה ב־LionWheel', cancelled: 'הסריקה בוטלה',
  gap: 'חסרה יציאה', gap_closed: 'פער אושר ידנית', pull_start: 'התחילה הוצאה', shortage: 'חוסר במשטח', surplus: 'עודף במשטח', pallet_ok: 'משטח שלם', manifest: 'נטענה רשימת חבילות', unknown_in: 'חבילה לא סרוקה נכנסה', unexpected_out: 'חבילה יצאה בלי נהג', town_set: 'נקבעה עיר'
};
let tab = 'live';
function office(t = tab) {
  tab = t;
  const r = show(`<nav aria-label="ראשי"><b>SortCart</b><p>${esc(me.warehouse)}</p>${TABS.map(([k, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}" ${k === tab ? 'aria-current="page"' : ''}>${n}</button>`).join('')}<span class="grow"></span><button id="toScan">מסך סריקה</button><button id="bye">יציאה</button></nav><main><p class="soft">טוען</p></main>`, 'office');
  $$('[data-t]', r).forEach((b) => { b.onclick = () => office(b.dataset.t); });
  $('#toScan').onclick = sorting; $('#bye').onclick = out;
  const m = $('main', r);
  ({ live, parcels, cages: cagesPage, report, files, team })[tab](m).catch((e) => { if (m.isConnected) m.innerHTML = `<h1>${esc(say(e))}</h1><button class="go" style="align-self:start">ניסיון נוסף</button>`, $('button', m).onclick = () => office(); });
}
const act = async (fn, after) => { try { await fn(); after?.(); } catch (e) { alert(say(e) + (e.data?.list ? '\n' + e.data.list.join('\n') : '')); } };

// ---- now ----
async function live(m) {
  let last = '';
  const draw = async () => {
    const d = await api('/live'); if (!m.isConnected) return;
    const key = JSON.stringify(d); if (key === last) return; last = key;
    const s = d.sum, cg = (x) => `כלוב ${x.num}, ${esc(x.cage)}`;
    const A = {
      gap: (a) => [`${cg(a)}: ${many(a.expected - a.counted, 'חסרה יציאה של חבילה אחת', 'יציאות חסרות')}`, `${esc(a.who)} סיים להוציא. נספרו ${a.counted} מתוך ${a.expected}.`, `<button class="go" data-gap="${a.cage_id}">טיפול</button>`],
      wrong: (a) => [`כלוב ${a.wnum}, ${esc(a.wname)}: חבילה ${esc(a.barcode)} הונחה בטעות`, `צריכה להיות ב${cg(a)}. נסרקה על ידי ${esc(a.who)}.`, `<button data-placed="${a.id}">הועברה לכלוב הנכון</button>`],
      town: (a) => [`אין כלוב ל${esc(a.town)}`, `${many(a.n, 'חבילה אחת מחכה', 'חבילות מחכות')} בצד. אחרי השיוך סורקים שוב.`, `<button class="go" data-town="${esc(a.town)}">שיוך לכלוב</button>`],
      unknown: (a) => [`חבילה ${esc(a.barcode)} לא נמצאה ב־LionWheel`, `בצד מ־${hm(a.ts)}. נסרקה על ידי ${esc(a.who)}.`, `<button data-again="${a.id}">חיפוש שוב</button><button data-set="${a.id}">קביעת עיר</button>`],
      stuck: (a) => [`חבילה ${esc(a.barcode)} נסרקה ולא הונחה`, `צריכה להיות ב${cg(a)}. נסרקה על ידי ${esc(a.who)}.`, `<button data-placed="${a.id}">היא בכלוב</button>`],
      event: (a) => [a.type === 'shortage' ? `חוסר במשטח ${of(a.note)}` : `${cg(a)}: ${EV[a.type]}`, `בשעה ${hm(a.ts)}${a.barcode ? ', חבילה ' + esc(a.barcode) : ''}`, `<button data-ack="${a.id}">טופל</button>`],
      pole: (a) => [`העמוד של ${cg(a)} לא מגיב`, 'אפשר להמשיך לעבוד. הסריקות נרשמות בלי אור.', ''],
      old: (a) => [`${cg(a)}: ${many(a.n, 'חבילה אחת נשארה', 'חבילות נשארו')} מיום קודם`, 'לא יצאו עם הנהג.', '']
    };
    const n = d.alerts.length;
    m.innerHTML = `<div class="row" style="align-items:flex-end"><h1>${n ? many(n, 'דבר אחד דורש טיפול', 'דברים דורשים טיפול') : 'הכול תקין'}</h1><div class="sums"><span><b>${s.received}</b> נקלטו היום</span><span><b>${s.inside}</b> בכלובים</span><span><b>${s.out}</b> יצאו היום</span><span><b>${s.aside}</b> בצד</span><span><b>${s.pending}</b> טרם הגיעו</span><span><b>${s.hour}</b> בשעה האחרונה</span><span><b>${s.caught}</b> טעויות נתפסו</span></div></div>
      <section aria-label="דורש טיפול">${d.alerts.map((a) => { const [t, x, b] = A[a.kind](a); return `<div class="al"><div><strong>${t}</strong><span class="soft">${x}</span></div><div class="row">${b}</div></div>`; }).join('')}</section>
      <div class="two"><section style="display:grid;gap:14px"><h2>הכלובים</h2><div class="tiles">${d.cages.map((c) => `<div class="tile ${c.red || c.pull?.status === 'gap' ? 'red' : c.lit || c.pull ? 'lit' : ''}"><div class="row"><h3>${c.num}. ${esc(c.name)}</h3><b>${c.n}</b></div><span>${c.red ? 'חבילה זרה בכלוב' : c.pull ? `יצאו ${c.pull.counted} מתוך ${c.pull.expected}` : c.lit ? 'האור דולק, מחכה להנחה' : c.n ? (c.driver ? 'מחכה ל' + esc(c.driver) : 'מחכה לנהג') : 'ריק'}</span></div>`).join('') || '<p>עוד אין כלובים. מתחילים במסך "כלובים וערים".</p>'}<div class="tile blk"><div class="row"><h3>בצד</h3><b>${s.aside}</b></div><span>בלי כלוב או לא נמצאו</span></div></div></section>
      <section><h2 style="margin-bottom:8px">מה קרה עכשיו</h2><div class="feed">${d.feed.map((e) => `<div><time>${hm(e.ts)}</time><span>${e.barcode ? esc(e.barcode) + ': ' : ''}${EV[e.type] || esc(e.type)}${/^wrong/.test(e.type) ? ` (${esc(e.note)})` : e.num ? `, כלוב ${e.num}` : ''}${['shortage', 'surplus', 'pallet_ok', 'manifest', 'gap'].includes(e.type) ? ' (' + of(e.note) + ')' : ''}${e.who ? `<span class="soft">, ${esc(e.who)}</span>` : ''}</span></div>`).join('') || '<p class="soft">עוד לא נסרקה חבילה.</p>'}</div></section></div>`;
    const on = (k, fn) => $$(`[data-${k}]`, m).forEach((b) => { b.onclick = () => fn(b.dataset[k]); });
    const redo = () => { last = ''; draw(); };
    on('placed', (id) => act(() => api(`/parcel/${id}/placed`, {}), redo)); on('ack', (id) => act(() => api(`/events/${id}/ack`, {}), redo));
    on('again', (id) => act(() => api(`/parcels/${id}/town`, {}), redo)); on('set', (id) => townDlg(id, redo)); on('town', (t) => assign(t, d.cages, redo)); on('gap', (id) => gapDlg(id, redo));
  };
  await draw(); every(2000, () => draw().catch(() => {}));
}
const townDlg = (id, after) => dialog('לאיזו עיר החבילה?', '<label>עיר<input name="town" required></label><p class="soft">אחרי השמירה סורקים את החבילה שוב.</p>', 'שמירה', async (v) => { await api(`/parcels/${id}/town`, v); closeDlg(); after(); });
const assign = (town, cages, after) => dialog(`לאיזה כלוב ${town}?`, `<label>כלוב<select name="cage">${cages.map((c) => `<option value="${c.id}">${c.num}. ${esc(c.name)}</option>`).join('')}</select></label>`, 'שיוך', async (v) => { await api('/towns', { town, cage: Number(v.cage) }); closeDlg(); after(); });
async function gapDlg(id, after) {
  try {
    const d = await api('/cage/' + id), left = d.parcels.filter((p) => p.status === 'in');
    const x = dialog(`כלוב ${d.cage.num}: מה נשאר?`, `<p>נספרו ${d.pull.counted} מתוך ${d.pull.expected}. סמן את מה שעדיין בכלוב. כל השאר יירשם כיצא.</p><div style="max-height:300px;overflow:auto">${left.map((p) => `<label style="display:flex;gap:12px;align-items:center;min-height:48px;border-bottom:1px solid var(--line)"><input type="checkbox" value="${p.id}" style="width:24px;min-height:24px">${esc(p.barcode)}, ${esc(p.town)}</label>`).join('')}</div>`, 'סגירת ההוצאה', async () => { const stay = $$('input:checked', x).map((i) => +i.value); await api(`/cage/${id}/finish`, { stay, force: !stay.length }); closeDlg(); after(); });
  } catch (e) { alert(say(e)); }
}

// ---- parcels ----
async function parcels(m) {
  const F = [['', 'הכול'], ['bad', 'חריגים'], ['pending', 'טרם הגיעו'], ['in', 'בכלוב'], ['out', 'יצאה'], ['aside', 'בצד']]; let st = '', wait, seq = 0;
  const cg = await api('/cages');
  m.innerHTML = `<div class="row"><h1>חיפוש חבילה</h1><button id="csv">הורדה לאקסל</button></div><div class="row" style="justify-content:flex-start"><input id="q" aria-label="חבילה, הזמנה, לקוח או עיר" placeholder="חבילה, הזמנה, לקוח או עיר" style="flex:1 1 260px;min-height:56px;font-size:20px"><select id="cg" aria-label="כלוב" style="width:auto;min-height:56px"><option value="">כל הכלובים</option>${cg.map((c) => `<option value="${c.id}">${c.num}. ${esc(c.name)}</option>`).join('')}</select>${F.map(([k, n]) => `<button data-f="${k}" aria-pressed="${k === st}" class="${k === st ? 'dark' : ''}">${n}</button>`).join('')}</div>
    <div class="two"><div class="sc" id="tb"></div><section class="box" id="log" aria-live="polite"><p class="soft">בחר חבילה כדי לראות מה קרה לה.</p></section></div>`;
  const url = (all) => `/parcels?q=${encodeURIComponent($('#q').value)}&status=${st}&cage=${$('#cg').value}${all ? '&all=1' : ''}`;
  const load = async () => {
    const n = ++seq, l = await api(url()); if (n !== seq || !m.isConnected) return;
    $('#tb').innerHTML = l.length ? `<table><thead><tr><th>חבילה</th><th>לקוח</th><th>עיר</th><th>כלוב</th><th>מצב</th><th>שעה</th></tr></thead><tbody>${l.map((p, i) => `<tr><td><button class="link" data-i="${i}">${esc(p.barcode)}</button></td><td>${esc(p.recipient)}</td><td>${esc(p.town || 'לא ידוע')}</td><td>${p.num ? `${p.num}. ${esc(p.cage)}` : ''}</td><td class="${p.status === 'aside' || p.wrong ? 'red-t' : ''}">${esc(state(p))}</td><td>${hm(p.out_at || p.scanned_at)}</td></tr>`).join('')}</tbody></table>${l.length === 200 ? '<p class="soft" style="padding:10px">מוצגות 200 האחרונות. אפשר לצמצם בחיפוש.</p>' : ''}` : '<p style="font-size:20px">לא נמצאה חבילה כזאת.</p>';
    $$('[data-i]', m).forEach((b) => { b.onclick = () => act(async () => {
      const p = l[b.dataset.i], g = await api(`/parcels/${p.id}/log`);
      $('#log').innerHTML = `<div><h2>חבילה ${esc(p.barcode)}</h2>${p.recipient || p.address ? `<b>${esc([p.recipient, p.address].filter(Boolean).join(', '))}</b><br>` : ''}<span class="soft">${esc(p.town || 'עיר לא ידועה')}${p.num ? `, כלוב ${p.num}` : ''}${p.order_ref ? `, הזמנה ${esc(p.order_ref)}` : ''}${p.kg ? `, ${p.kg} ק"ג` : ''}</span></div>${g.map((e) => `<div style="display:flex;gap:14px"><b style="flex:none;width:52px">${hm(e.ts)}</b><span>${EV[e.type] || esc(e.type)}${e.type === 'wrong_cage' || e.type === 'wrong_truck' ? ' ' + esc(e.note) : e.num ? `, כלוב ${e.num}` : e.note ? `: ${esc(e.note)}` : ''}${SRC[e.src] ? `, ${SRC[e.src]}` : ''}${e.who ? `<span class="soft">, ${esc(e.who)}</span>` : ''}</span></div>`).join('') || '<p>עוד לא נסרקה.</p>'}${['pending', 'aside'].includes(p.status) ? '<button id="tn">קביעת עיר</button>' : ''}`;
      if ($('#tn')) $('#tn').onclick = () => townDlg(p.id, load);
    }); });
  };
  $('#q').oninput = () => { clearTimeout(wait); wait = setTimeout(() => load().catch(() => {}), 250); }; $('#cg').onchange = () => act(load);
  $$('[data-f]', m).forEach((b) => { b.onclick = () => { st = b.dataset.f; $$('[data-f]', m).forEach((x) => { x.className = x === b ? 'dark' : ''; x.ariaPressed = x === b; }); act(load); }; });
  $('#csv').onclick = () => act(async () => csv('חבילות', await api(url(true), null, 60000)));
  await load();
}
function csv(name, rows) {
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const full = (t) => (t ? new Date(t).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }).replace(',', '') : '');
  const lines = [['חבילה', 'הזמנה', 'לקוח', 'כתובת', 'עיר', 'כלוב', 'קו', 'מצב', 'נקלטה', 'יצאה', 'עובד', 'ק"ג'], ...rows.map((p) => [p.barcode, p.order_ref, p.recipient, p.address, p.town, p.num, p.cage, state(p), full(p.received_at), full(p.out_at), p.who, p.kg])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = `SortCart ${name} ${today()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---- cages and towns ----
async function cagesPage(m) {
  const d = await api('/map'), again = () => office('cages');
  m.innerHTML = `<div class="row"><h1>איזו עיר הולכת לאיזה כלוב</h1><div class="row"><button id="up">העלאת אקסל</button><button class="go" id="nw">כלוב חדש</button></div></div>
    <form class="row" id="chk" style="justify-content:flex-start"><input id="ct" aria-label="בדיקת עיר" placeholder="בדיקה: לאן הולכת עיר?" style="flex:0 1 300px"><button type="submit">בדיקה</button><b id="cr" role="status"></b></form>
    <div class="sc"><table style="min-width:760px"><thead><tr><th style="width:8%">כלוב</th><th style="width:15%">קו</th><th>ערים</th><th style="width:12%">נהג</th><th style="width:14%">עמוד</th><th style="width:12%"><span class="soft">פעולה</span></th></tr></thead><tbody>${d.cages.map((c) => `<tr><td style="font-size:26px;font-weight:700">${c.num}</td><td><b>${esc(c.name)}</b></td><td><div class="chips">${c.towns.map((t) => `<span>${esc(t)}</span>`).join('') || '<span class="red-t">אין ערים</span>'}</div></td><td>${esc(d.drivers.find((x) => x.id === c.driver_id)?.name || 'כל נהג')}</td><td>${c.pole_on ? 'מחובר' : c.has_pole ? (c.pole_seen ? '<span class="red-t">לא מגיב</span>' : 'מחכה לחיבור') : 'בלי עמוד'}</td><td><button data-e="${c.id}" aria-label="עריכת כלוב ${c.num}">עריכה</button></td></tr>`).join('') || '<tr><td colspan="6">עוד אין כלובים. אפשר להעלות אקסל עם עמודות עיר וכלוב, או להוסיף אחד אחד.</td></tr>'}</tbody></table></div>`;
  $('#chk').onsubmit = (e) => { e.preventDefault(); const t = $('#ct').value, c = d.cages.find((x) => x.towns.some((y) => normTown(y) === normTown(t))); $('#cr').textContent = !t.trim() ? '' : c ? `כלוב ${c.num}, ${c.name}` : 'אין כלוב לעיר הזאת'; };
  $('#up').onclick = () => pick(async (rows) => {
    const g = columns(rows, { town: ['עיר', 'יישוב', 'ישוב', 'town', 'city'], num: ['מספר', 'num'], cage: ['כלוב', 'קו', 'cage', 'route', 'line'] });
    if (!g.has.town || !g.has.cage) throw new Error('empty_file');
    if (d.cages.length && !confirm('הרשימה בקובץ תחליף את החלוקה הנוכחית. להמשיך?')) return;
    const r = await api('/map/import', { rows: g.rows }, 60000); alert(`${r.towns} ערים ב־${r.cages} כלובים`); again();
  });
  const edit = (c) => {
    const x = dialog(c ? `כלוב ${c.num}` : 'כלוב חדש', `<label>מספר<input name="num" type="number" min="1" max="999" required value="${c?.num ?? (Math.max(0, ...d.cages.map((k) => k.num)) + 1)}"></label><label>שם הקו<input name="name" required maxlength="40" value="${esc(c?.name)}"></label><label>ערים, אחת בכל שורה<textarea name="towns" rows="6">${esc(c?.towns.join('\n'))}</textarea></label><label>נהג<select name="driver_id"><option value="">כל נהג</option>${d.drivers.map((u) => `<option value="${u.id}" ${u.id === c?.driver_id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>${c ? `<div class="row"><button type="button" id="pk">${c.has_pole ? 'מפתח חדש לעמוד' : 'חיבור עמוד'}</button>${c.has_pole ? '<button type="button" id="pr">ניתוק העמוד</button>' : ''}<button type="button" id="del" class="red-t">מחיקת הכלוב</button></div>` : ''}`, 'שמירה', async (v) => { const r = await api('/cages', { ...v, id: c?.id, towns: v.towns.split(/[\n,]/) }); closeDlg(); if (r.moved.length) alert('הועברו לכאן: ' + r.moved.join(', ')); again(); });
    if (!c) return;
    $('#pk', x).onclick = () => act(async () => { if (c.has_pole && !confirm('המפתח הישן יפסיק לעבוד. להמשיך?')) return; const k = await api(`/cages/${c.id}/pole`, {}); const y = dialog(`מפתח לעמוד של כלוב ${c.num}`, `<p>להעתיק עכשיו לקוד של העמוד. לא נציג אותו שוב.</p><code>${esc(k.key)}</code><button type="button" id="cp">העתקה</button>`); $('#cp', y).onclick = () => navigator.clipboard.writeText(k.key).then(() => { $('#cp', y).textContent = 'הועתק'; }); y.addEventListener('close', again, { once: true }); });
    if ($('#pr', x)) $('#pr', x).onclick = () => act(() => api(`/cages/${c.id}/pole`, { remove: true }), () => { closeDlg(); again(); });
    $('#del', x).onclick = () => { if (confirm(`למחוק את כלוב ${c.num}?`)) act(() => api(`/cages/${c.id}/delete`, {}), () => { closeDlg(); again(); }); };
  };
  $('#nw').onclick = () => edit(null); $$('[data-e]', m).forEach((b) => { b.onclick = () => edit(d.cages.find((c) => c.id === +b.dataset.e)); });
}
// ---- reading Excel / CSV ----
function pick(fn) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx,.xls,.csv';
  i.onchange = () => i.files[0] && act(async () => {
    await script('/xlsx.js'); const f = i.files[0];
    const wb = /\.csv$/i.test(f.name) ? XLSX.read((await f.text()).replace(/^\uFEFF/, ''), { type: 'string', raw: true }) : XLSX.read(await f.arrayBuffer(), { type: 'array' });
    await fn(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }));
  });
  i.click();
}
function columns(rows, want) {
  const all = Object.values(want).flat(), at = rows.slice(0, 15).findIndex((r) => r.filter((c) => all.some((w) => String(c).toLowerCase().includes(w))).length >= 2);
  if (at < 0) throw new Error('empty_file');
  const head = rows[at].map((h) => String(h).trim().toLowerCase()), used = new Set(), ix = {};
  for (const exact of [true, false]) for (const [k, names] of Object.entries(want)) { if (ix[k] >= 0) continue; const i = head.findIndex((h, j) => !used.has(j) && names.some((n) => (exact ? h === n : h.includes(n)))); if (i >= 0) { ix[k] = i; used.add(i); } }
  return { has: Object.fromEntries(Object.keys(want).map((k) => [k, ix[k] >= 0])), rows: rows.slice(at + 1).map((r) => Object.fromEntries(Object.entries(ix).map(([k, i]) => [k, String(r[i] ?? '').trim()]))) };
}

// ---- report ----
let repDay = null;
async function report(m) {
  const d = await api('/report' + (repDay ? '?day=' + repDay : '')), t = (k) => d.cages.reduce((a, c) => a + c[k], 0), top = Math.max(1, ...d.hours.map((h) => h.n)), caught = t('caught');
  m.innerHTML = `<div class="row"><div><h1>${caught ? many(caught, 'טעות אחת נתפסה לפני היציאה', 'טעויות נתפסו לפני היציאה') : t('received') ? 'יום בלי טעויות' : 'לא נקלטו חבילות'}</h1><p class="soft" style="font-size:20px">${dayText(d.day)}. ${t('received') + d.aside} נקלטו, ${t('out')} יצאו${d.aside ? `, ${d.aside} בצד` : ''}.</p></div><div class="row noprint"><input type="date" id="dy" aria-label="יום אחר" value="${d.day}" max="${today()}" style="width:auto"><button id="pr">הדפסה</button><button class="go" id="xl">הורדה לאקסל</button></div></div>
    <div class="two"><section><h2>לפי קו</h2><div class="sc"><table><thead><tr><th>קו</th><th>נקלטו</th><th>יצאו</th><th>נשארו</th><th>טעויות שנתפסו</th></tr></thead><tbody>${d.cages.map((c) => `<tr><td><b>${c.num}. ${esc(c.name)}</b></td><td>${c.received}</td><td>${c.out}</td><td class="${c.stayed ? 'red-t' : ''}">${c.stayed}</td><td>${c.caught}</td></tr>`).join('')}</tbody><tfoot><tr><th>סך הכול</th><td>${t('received')}</td><td>${t('out')}</td><td>${t('stayed')}</td><td>${caught}</td></tr></tfoot></table></div></section>
    <section style="display:grid;gap:26px"><div><h2 style="margin-bottom:10px">חבילות שנקלטו בכל שעה</h2>${d.hours.map((h) => `<div class="bar"><time>${String(h.h).padStart(2, '0')}:00</time><div><i class="${h.n === top ? 'top' : ''}" style="width:${h.n / top * 100}%"></i></div><b>${h.n}</b></div>`).join('') || '<p class="soft">אין נתונים</p>'}</div>
    <div><h2>סריקות לפי עובד</h2>${d.crew.map((c) => `<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0"><span>${esc(c.name)}</span><b>${c.n}</b></div>`).join('') || '<p class="soft">אין נתונים</p>'}</div></section></div>
    ${d.shortages.length ? `<section class="box"><h2>חוסרים במשטחים</h2>${d.shortages.map((s) => `<span>${of(s)}</span>`).join('')}</section>` : ''}${d.manual ? `<p>${many(d.manual, 'פער אחד אושר ידנית על ידי נהג או מנהל', 'פערים אושרו ידנית')}</p>` : ''}
    ${d.stayed.length ? `<section class="box"><h2>נשארו במחסן</h2>${d.stayed.map((p) => `<span><b>${esc(p.barcode)}</b> בכלוב ${p.num}, ${esc(p.cage)}. נקלטה ב־${hm(p.received_at)}.</span>`).join('')}</section>` : ''}`;
  $('#dy').onchange = (e) => { repDay = e.target.value || null; office('report'); }; $('#pr').onclick = () => print();
  $('#xl').onclick = () => act(async () => csv('דוח', await api(`/parcels?q=&status=&day=${d.day}&all=1`, null, 60000)));
}

// ---- files and printing ----
async function files(m) {
  const cg = await api('/cages');
  m.innerHTML = `<h1 class="noprint">קבצים והדפסה</h1><div class="two noprint"><section class="con"><h2>רשימת החבילות של היום</h2><p class="soft">לא חובה כש־LionWheel מחובר, אבל כך אפשר למיין גם בלי אינטרנט ולדעת מה חסר במשטח. עמודות: ברקוד, עיר, ואם יש גם הזמנה, לקוח, כתובת, משקל ומשטח.</p><button class="go" id="mf" style="justify-self:start">העלאת אקסל</button><p id="mo" role="status"></p></section>
    <section class="con"><h2>מחסן להדגמה</h2><p class="soft">ממלא את המערכת בכלובים, ערים ו־48 משלוחים עם שמות וכתובות מומצאים. טעינה חוזרת מתחילה את ההדגמה מחדש.</p><div class="row" style="justify-content:flex-start"><button id="dm" class="go">טעינת ההדגמה</button><button id="dc">מחיקת ההדגמה</button></div><p id="do" role="status"></p></section></div>
    <section class="con noprint"><h2>מדבקות</h2><p class="soft">מדבקת כלוב נסרקת על ידי הנהג ופותחת את הכלוב שלו. מדבקות חבילה מיועדות לאימון.</p><div class="row" style="justify-content:flex-start"><button id="lc">מדבקות לכלובים</button><button id="lb">מדבקות לחבילות</button><button id="pr" hidden class="go">הדפסה</button></div></section><div class="labels" id="lab"></div>`;
  const out = $('#mo');
  $('#mf').onclick = () => pick(async (rows) => { const g = columns(rows, { barcode: ['ברקוד', 'barcode', 'tracking', 'מעקב', 'מספר משלוח'], town: ['עיר', 'city', 'town', 'יעד', 'destination'], order: ['הזמנה', 'order'], kg: ['משקל', 'kg', 'weight'], pallet: ['משטח', 'pallet'], recipient: ['שם לקוח', 'שם מקבל', 'נמען', 'לקוח', 'recipient'], address: ['כתובת', 'רחוב', 'address'] }); if (!g.has.barcode || !g.has.town) throw new Error('empty_file'); const r = await api('/manifest', { rows: g.rows }, 120000); out.innerHTML = `<b>${r.n} חבילות נטענו.</b>${r.lost.length ? ` <span class="red-t">אין כלוב ל: ${esc(r.lost.join(', '))}</span>` : ''}`; });
  $('#dm').onclick = () => act(async () => { const b = $('#dm'); b.disabled = true; try { const r = await api('/demo/load', {}, 60000); $('#do').innerHTML = `<b>ההדגמה מוכנה.</b> לסריקה חיה: ${r.first} עד ${r.last}`; } finally { b.disabled = false; } });
  $('#dc').onclick = () => act(() => api('/demo/clear', {}), () => { $('#do').textContent = 'ההדגמה נמחקה'; });
  const qr = (t) => { const q = qrcode(0, 'M'); q.addData(t); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); };
  const draw = (l) => { $('#lab').innerHTML = l.map(([t, a, b]) => `<div class="lab">${qr(t)}<b>${esc(a)}</b><span>${esc(b)}</span></div>`).join('') || '<p>אין מה להדפיס.</p>'; $('#pr').hidden = !l.length; };
  $('#lc').onclick = () => act(async () => { await script('/qr.js'); draw(cg.map((c) => [`${location.origin}/?cage=${c.id}`, `כלוב ${c.num}`, c.name])); });
  $('#lb').onclick = () => act(async () => { await script('/qr.js'); draw((await api('/parcels?q=&status=pending')).slice(0, 40).map((p) => [p.barcode, p.barcode, p.town])); });
  $('#pr').onclick = () => print();
}

// ---- team and connections ----
const ROLE = { worker: 'מחסנאי', driver: 'נהג', manager: 'מנהל' };
async function team(m) {
  const d = await api('/team'), again = () => office('team');
  m.innerHTML = `<div class="row"><h1>עובדים וחיבורים</h1><button class="go" id="nw">עובד חדש</button></div><div class="two"><div class="sc"><table><thead><tr><th>שם</th><th>תפקיד</th><th>סריקות היום</th><th>כניסה אחרונה</th><th><span class="soft">פעולה</span></th></tr></thead><tbody>${d.users.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${ROLE[u.role]}</td><td>${u.role === 'driver' ? '' : u.n}</td><td>${u.last_at ? new Date(u.last_at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }) : 'עוד לא'}</td><td><button data-e="${u.id}" aria-label="עריכת ${esc(u.name)}">עריכה</button></td></tr>`).join('')}</tbody></table></div>
    <section><div class="con"><h2>קוד המחסן</h2><p class="soft">מקלידים פעם אחת בכל טלפון או סורק חדש, בכתובת <code>${esc(location.host)}</code></p><div class="row"><code style="font-size:28px;font-weight:700">${esc(d.join_code)}</code><button id="jc">החלפת קוד</button></div></div>
    <div class="con"><h2>LionWheel</h2><p>${d.lw ? 'מחובר, קריאה בלבד' : 'לא מחובר. חבילות מזוהות רק מהרשימה שהועלתה.'}</p><button id="lw" style="justify-self:start">${d.lw ? 'בדיקה או החלפת מפתח' : 'חיבור'}</button></div>
    <div class="con"><h2>קריאת תווית מצילום</h2><p>${d.ai ? 'פעילה' : 'לא פעילה. צריך מפתח בשרת.'}</p></div></section></div>`;
  const edit = (u) => {
    const x = dialog(u ? u.name : 'עובד חדש', `<label>שם<input name="name" required maxlength="40" value="${esc(u?.name)}"></label><label>תפקיד<select name="role">${Object.entries(ROLE).map(([k, n]) => `<option value="${k}" ${k === (u?.role || 'worker') ? 'selected' : ''}>${n}</option>`).join('')}</select></label><label><span id="pl"></span><input name="pass" autocomplete="new-password" ${u ? '' : 'required'}></label>${u && u.id !== d.me ? '<button type="button" class="red-t" id="del">הסרת העובד</button>' : ''}`, 'שמירה', async (v) => { await api('/users', { ...v, id: u?.id }); closeDlg(); again(); });
    const f = $('form', x), lab = () => { const mg = f.role.value === 'manager'; $('#pl', x).textContent = (mg ? 'סיסמה, לפחות 8 תווים' : 'קוד אישי, 4 ספרות') + (u ? '. ריק: בלי שינוי' : ''); f.pass.inputMode = mg ? 'text' : 'numeric'; f.pass.type = mg ? 'password' : 'text'; }; f.role.onchange = lab; lab();
    if ($('#del', x)) $('#del', x).onclick = () => { if (confirm(`להסיר את ${u.name}?`)) act(() => api(`/users/${u.id}/delete`, {}), () => { closeDlg(); again(); }); };
  };
  $('#nw').onclick = () => edit(null); $$('[data-e]', m).forEach((b) => { b.onclick = () => edit(d.users.find((u) => u.id === +b.dataset.e)); });
  $('#jc').onclick = () => { if (confirm('הקוד הישן יפסיק לעבוד במכשירים חדשים. מכשירים מחוברים יישארו מחוברים.')) act(() => api('/team/code', {}), again); };
  $('#lw').onclick = () => dialog('חיבור ל־LionWheel', `<p>המערכת רק קוראת נתונים. היא לא משנה דבר ב־LionWheel.</p><label>כתובת<input name="base" type="url" dir="ltr" required value="${esc(d.lw_base || 'https://members.lionwheel.com/api/v1')}"></label><label>מפתח${d.lw ? '. ריק: המפתח הקיים' : ''}<input name="key" type="password" dir="ltr" autocomplete="off" ${d.lw ? '' : 'required'}></label>`, 'שמירה ובדיקה', async (v) => { await api('/team/lionwheel', v, 20000); closeDlg(); alert('החיבור עובד'); again(); });
}
