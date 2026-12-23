// The phone side: sign in, sorting, pallets, drivers. The office screens are in office.js.
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const HE = {
  wrong_code: 'הקוד לא נכון', wrong_pass: 'הקוד או הסיסמה לא נכונים', locked: 'יותר מדי ניסיונות. נסה שוב בעוד 5 דקות', slow_down: 'יותר מדי ניסיונות. חכה דקה', weak_pass: 'סיסמת מנהל צריכה לפחות 8 תווים',
  bad_pin: 'קוד אישי הוא 4 ספרות', not_paired: 'המכשיר לא מחובר למחסן', lionwheel_down: 'אין חיבור ל־LionWheel', ai_failed: 'לא הצלחתי לקרוא את התמונה. נסה שוב', no_ai: 'קריאת תמונה לא הופעלה', bad_number: 'המספר לא תקין',
  num_taken: 'כבר יש כלוב עם המספר הזה', cage_not_empty: 'יש חבילות בכלוב. צריך לרוקן אותו קודם', name_taken: 'השם כבר קיים', still_unknown: 'עדיין לא נמצאה ב־LionWheel', town_twice: 'אותה עיר מופיעה בשני כלובים', empty_file: 'לא נמצאו שורות מתאימות בקובץ',
  not_allowed: 'אין הרשאה', not_your_cage: 'הכלוב משויך לנהג אחר', own_role: 'אי אפשר להסיר את עצמך', bad_address: 'הכתובת לא מוכרת', need_key: 'צריך להדביק את המפתח', missing: 'חסרים פרטים', offline: 'אין חיבור לאינטרנט'
};
const say = (e) => HE[e.message] || 'משהו השתבש. נסה שוב';
async function api(path, body, ms = 12000) {
  let r;
  try { r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) }); }
  catch { throw new Error('offline'); }
  const d = await r.json().catch(() => { throw new Error('offline'); });
  if (!r.ok) { const e = new Error(d.error); e.data = d; if (r.status === 401 && d.error === 'signed_out') { leave(); boot(); } throw e; }
  return d;
}

// ---- sound, voice, buzz ----
let ac;
function beep(ok) {
  try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); const o = ac.createOscillator(), g = ac.createGain(), t = ok ? 0.15 : 0.5; o.connect(g); g.connect(ac.destination); o.type = ok ? 'sine' : 'square'; o.frequency.value = ok ? 1200 : 220; g.gain.setValueAtTime(0.35, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + t); o.start(); o.stop(ac.currentTime + t); } catch {}
  try { navigator.vibrate?.(ok ? 60 : [160, 80, 160]); } catch {}
}
function speak(text) {
  if (!('speechSynthesis' in window) || store.get('sc_mute')) return;
  speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'he-IL';
  const v = speechSynthesis.getVoices().find((x) => /^(he|iw)/i.test(x.lang)); if (v) u.voice = v; speechSynthesis.speak(u);
}

// ---- screens ----
let me = null, view = null, timers = [];
const every = (ms, fn) => { timers.push(setInterval(() => document.visibilityState === 'visible' && fn(), ms)); };
function leave() { timers.forEach(clearInterval); timers = []; cam.stop(); onCode = null; unflood(); }
function show(html, cls = 'phone') { leave(); const a = $('#app'); a.innerHTML = `<div class="${cls}">${html}</div>`; window.scrollTo(0, 0); return a.firstChild; }
const flood = (kind, html) => { const f = $('#flood'); f.className = kind; f.innerHTML = `<div class="in" role="${kind === 'bad' ? 'alert' : 'status'}">${html}</div>`; f.hidden = false; return f; };
const unflood = () => { $('#flood').hidden = true; };
const isFlood = () => !$('#flood').hidden;
const ringSvg = (n = 12, lit = n, c = '#fff', off = '#4a66ea', back = 'var(--go2)') => `<svg viewBox="0 0 320 320" aria-hidden="true">${back ? `<circle cx="160" cy="160" r="142" fill="none" stroke="${back}" stroke-width="34"/>` : ''}${Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return `<circle cx="${(160 + 142 * Math.cos(a)).toFixed(1)}" cy="${(160 + 142 * Math.sin(a)).toFixed(1)}" r="${n > 24 ? 6 : 11}" fill="${i < lit ? c : off}"/>`; }).join('')}</svg>`;
const TICK = '<svg width="200" height="200" viewBox="0 0 220 220" aria-hidden="true"><circle cx="110" cy="110" r="106" fill="#1238e0"/><path d="M58 114l36 36 68-76" fill="none" stroke="#fff" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const BOX = '<svg width="190" height="190" viewBox="0 0 230 230" aria-hidden="true"><path d="M30 78L115 40l85 38v92l-85 40-85-40z" fill="#c69459"/><path d="M115 118v92l85-40V78z" fill="#a87843"/><path d="M30 78l85 40 85-40-85-38z" fill="#dcb27d"/><path d="M68 58l86 40v26l18-8V90L86 50z" fill="#f1dcbd"/></svg>';
const FRAME = '<svg viewBox="0 0 300 190" aria-hidden="true"><path d="M4 44V4h40M256 4h40v40M296 146v40h-40M44 186H4v-40" fill="none" stroke="#7f9bff" stroke-width="7"/></svg>';

// ---- reading barcodes: hardware scanner (types and presses Enter) or camera ----
let onCode = null;
const gun = $('#gun');
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement !== gun;
const aim = () => { if (onCode && !typing() && !$('#dlg').open && document.activeElement !== gun) gun.focus({ preventScroll: true }); };
setInterval(aim, 400);
gun.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const v = gun.value.trim(); gun.value = ''; if (v) onCode?.(v, 'gun'); } });
const clean = (v) => String(v).trim().toUpperCase();
const cageLink = (v) => { const m = String(v).match(/[?&]cage=(\d+)/i); return m && Number(m[1]); };

const cam = {
  on: false, last: '', at: 0,
  async start(box) {
    this.stop();
    let st;
    try { st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }); }
    catch { alert('אין גישה למצלמה. צריך לאשר אותה בהגדרות הדפדפן.'); return false; }
    if (!box.isConnected) { st.getTracks().forEach((t) => t.stop()); return false; }
    this.st = st; this.on = true; this.box = box;
    const v = document.createElement('video'); v.playsInline = v.muted = v.autoplay = true; v.srcObject = st; box.prepend(v); this.v = v; await v.play().catch(() => {});
    navigator.wakeLock?.request('screen').then((w) => { this.wake = w; }).catch(() => {});
    const t = st.getVideoTracks()[0], caps = t.getCapabilities?.() || {}, ctl = document.createElement('div'); ctl.className = 'ctl'; this.ctl = ctl;
    if (caps.focusMode?.includes('continuous')) t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    if (caps.torch) { const b = document.createElement('button'); b.textContent = 'פנס'; let on = false; b.onclick = () => t.applyConstraints({ advanced: [{ torch: (on = !on) }] }).catch(() => {}); ctl.append(b); }
    if (caps.zoom) for (const [s, d, l] of [['+', 1, 'הגדלה'], ['−', -1, 'הקטנה']]) { const b = document.createElement('button'); b.textContent = s; b.ariaLabel = l; b.onclick = () => { const z = t.getSettings().zoom || caps.zoom.min; t.applyConstraints({ advanced: [{ zoom: Math.max(caps.zoom.min, Math.min(caps.zoom.max, z + d * (caps.zoom.max - caps.zoom.min) / 10)) }] }).catch(() => {}); }; ctl.append(b); }
    box.append(ctl); this.loop(v); return true;
  },
  async loop(v) {
    let read;
    if ('BarcodeDetector' in window) { try { const d = new BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'itf'] }); read = async () => (await d.detect(v)).map((c) => c.rawValue); } catch {} }
    if (!read) {
      await script('/zxing.js'); const Z = window.ZXing, r = new Z.MultiFormatReader(), F = Z.BarcodeFormat, h = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [F.QR_CODE, F.CODE_128, F.CODE_39, F.EAN_13, F.EAN_8, F.UPC_A, F.ITF]], [Z.DecodeHintType.TRY_HARDER, true]]);
      const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
      read = async () => { c.width = 1280; c.height = Math.round(1280 * v.videoHeight / v.videoWidth); x.drawImage(v, 0, 0, c.width, c.height); try { return [r.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c))), h).getText()]; } catch { return []; } };
    }
    while (this.on && this.v === v) {
      if (v.readyState >= 2 && v.videoWidth && !isFlood() && !$('#dlg').open) for (const code of await read().catch(() => [])) {
        const now = Date.now(); if (code === this.last && now - this.at < 4000) { this.at = now; continue; }
        this.last = code; this.at = now; onCode?.(code, 'cam'); break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  },
  stop() { this.on = false; this.st?.getTracks().forEach((t) => t.stop()); this.v?.remove(); this.ctl?.remove(); this.wake?.release().catch(() => {}); this.st = this.v = this.wake = null; }
};
const loaded = {};
const script = (src) => loaded[src] ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; no(new Error('offline')); }; document.head.append(s); });

// ---- start ----
async function boot() {
  let d;
  try { d = await api('/me'); if (d.user) store.set('sc_me', d); }
  catch (e) {
    d = store.get('sc_me');
    if (!d?.user) { show(`<h1>אין חיבור</h1><p>בדוק את האינטרנט ונסה שוב.</p><button class="big go" id="r">ניסיון נוסף</button>`); $('#r').onclick = boot; return; }
  }
  me = d;
  if (d.user) return home();
  if (d.people) return login(d);
  if (d.setup) return setup();
  pairing();
}
const wanted = () => Number(new URLSearchParams(location.search).get('cage')) || null;
function home() {
  if (wanted()) return driver(wanted());
  if (me.user.role === 'manager') return office();
  if (me.user.role === 'driver') return driver();
  sorting();
}
async function out() { try { await api('/logout', {}); store.set('sc_me', null); boot(); } catch (e) { alert(say(e)); } }
const onForm = (f, fn) => { f.onsubmit = async (e) => { e.preventDefault(); const b = $('[type=submit]', f), er = $('.err', f); b.disabled = true; er.textContent = ''; try { await fn(Object.fromEntries(new FormData(f))); } catch (x) { er.textContent = say(x); if (x.data?.list) er.textContent += ': ' + x.data.list.join(', '); } finally { b.disabled = false; } }; };
function setup() {
  const r = show(`<h1>מחסן חדש</h1><form style="display:grid;gap:14px"><label>קוד הקמה<input name="code" required autocomplete="off"></label><label>שם המחסן<input name="warehouse" required></label><label>שם המנהל<input name="name" required autocomplete="username"></label><label>סיסמה, לפחות 8 תווים<input name="pass" type="password" minlength="8" required autocomplete="new-password"></label><p class="err" role="alert"></p><button class="big go" type="submit">הקמה</button></form>`);
  onForm($('form', r), async (v) => { await api('/setup', v); boot(); });
}
function pairing() {
  const r = show(`<h1>חיבור המכשיר למחסן</h1><p class="soft">פעם אחת לכל מכשיר. הקוד נמצא אצל המנהל, במסך "עובדים וחיבורים".</p><form style="display:grid;gap:14px"><label>קוד המחסן<input name="code" required autocomplete="off" autocapitalize="characters" dir="ltr" style="font-size:28px;min-height:70px;text-align:center"></label><p class="err" role="alert"></p><button class="big go" type="submit">חיבור</button></form>`);
  onForm($('form', r), async (v) => { await api('/pair', v); boot(); });
}
function login(d) {
  let who = d.people.find((p) => p.id === store.get('sc_who')) || null, pin = '', busy = false;
  const r = show('<div></div>');
  const enter = async (pass) => { if (busy) return; busy = true; try { await api('/login', { id: who.id, pass }); store.set('sc_who', who.id); await boot(); } catch (e) { pin = ''; draw(say(e)); beep(false); } finally { busy = false; } };
  const draw = (msg = '') => {
    r.innerHTML = `<div><h1>מי במשמרת?</h1><p class="soft">${esc(d.warehouse)}</p></div><div class="names">${d.people.map((p) => `<button data-id="${p.id}" class="${who?.id === p.id ? 'on' : ''}" aria-pressed="${who?.id === p.id}">${esc(p.name)}</button>`).join('')}</div>
    ${!who ? '' : who.role === 'manager' ? `<form style="display:grid;gap:14px"><label>סיסמה<input name="pass" type="password" required autocomplete="current-password"></label><button class="big go" type="submit">כניסה</button></form>`
      : `<p class="soft">קוד אישי, 4 ספרות</p><div class="dots" role="status" aria-label="הוקלדו ${pin.length} ספרות">${[0, 1, 2, 3].map((i) => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div><div class="keys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => `<button data-k="${k}" aria-label="${k === 'C' ? 'ניקוי' : k === '⌫' ? 'מחיקה' : k}">${k}</button>`).join('')}</div>`}<p class="err" role="alert">${esc(msg)}</p>`;
    $$('[data-id]', r).forEach((b) => { b.onclick = () => { who = d.people.find((p) => p.id === +b.dataset.id); pin = ''; draw(); }; });
    $$('[data-k]', r).forEach((b) => { b.onclick = () => { const k = b.dataset.k; pin = k === 'C' ? '' : k === '⌫' ? pin.slice(0, -1) : (pin + k).slice(0, 4); draw(); if (pin.length === 4) enter(pin); }; });
    const f = $('form', r); if (f) { f.onsubmit = (e) => { e.preventDefault(); enter(f.pass.value); }; f.pass.focus(); }
  };
  draw();
}

// ---- no internet: keep sorting from the list saved on the phone ----
const queue = { get: () => store.get('sc_q', []), set: (q) => { store.set('sc_q', q); net(); } };
let flushing = false, down = false;
function net() { const n = queue.get().length, e = $('#net'); const t = n === 1 ? 'סריקה אחת שמורה' : n + ' סריקות שמורות'; e.hidden = !(n || down); document.body.classList.toggle('net', !e.hidden); e.textContent = down ? `אין אינטרנט. ${n ? t + ' בטלפון' : 'אפשר להמשיך לסרוק'}` : `נשלחות עכשיו: ${t}`; }
async function flush() {
  if (flushing || !me?.user) return; flushing = true;
  try {
    let q = queue.get();
    while (q.length) { try { await api('/scan', { ...q[0], offline: true }); } catch (e) { if (['offline', 'lionwheel_down', 'server', 'signed_out', 'slow_down'].includes(e.message) || !e.data) { down = e.message === 'offline'; return; } } q = queue.get().slice(1); queue.set(q); }
    if (down) { await api('/me'); down = false; saveOffline(); }
  } catch { down = true; } finally { flushing = false; net(); }
}
setInterval(() => { if (down || queue.get().length) flush(); }, 5000);
addEventListener('online', flush); addEventListener('offline', () => { down = true; net(); });
const saveOffline = () => api('/offline').then((d) => store.set('sc_off', d)).catch(() => {});
function offlineScan(item) {
  down = true;
  const o = store.get('sc_off'), town = o?.boxes[item.code], cage = town && o.cages.find((c) => c.id === o.towns[normTown(town)]);
  if (!cage) { net(); return { result: 'offline' }; }
  const q = queue.get(); if (!q.some((x) => x.code === item.code)) q.push(item); queue.set(q);
  return { result: 'ok', parcel: { barcode: item.code, town, status: 'in', cage } };
}

// ---- sorting ----
let pal = null, count = 0;
function sorting() {
  count = me.today || 0; let last = 'מוכן לסריקה', chain = Promise.resolve(), poll = null, auto = null, now = 0;
  const r = show(`<div class="pad row"><div><h1 style="font-size:26px" id="ttl">קליטה</h1><span class="soft" id="cnt"></span></div><div><button class="link" id="menu">עוד</button></div></div>
    <div class="cam" id="cam">${FRAME}<p>סרוק עם הסורק, או הפעל מצלמה</p></div>
    <div class="pad" style="display:grid;gap:12px"><button class="big go" id="go">הפעלת מצלמה</button><div class="row"><span class="soft" id="last" style="flex:1"></span><button id="man">הקלדת מספר</button></div></div>`, 'phone scan');
  const head = () => { $('#ttl').textContent = pal ? pal.name : 'קליטה'; $('#cnt').textContent = pal ? `${pal.counted} מתוך ${pal.expected} ארגזים` : `${me.user.name}, ${count} חבילות היום`; $('#last').textContent = last; };
  head(); saveOffline(); flush();
  const camBtn = async () => { if (cam.on) { cam.stop(); $('#go').textContent = 'הפעלת מצלמה'; $('#cam p').textContent = 'סרוק עם הסורק, או הפעל מצלמה'; } else if (await cam.start($('#cam'))) { $('#go').textContent = 'כיבוי מצלמה'; $('#cam p').textContent = 'כוון את הברקוד למסגרת'; } };
  $('#go').onclick = camBtn;
  $('#man').onclick = () => dialog('מספר החבילה', `<input name="code" required autocomplete="off" inputmode="text" aria-label="מספר החבילה" style="font-size:28px;min-height:68px">`, 'חיפוש', async (v) => { closeDlg(); onCode?.(v.code, 'hand'); });
  $('#menu').onclick = menu;
  const close = () => { clearInterval(poll); clearTimeout(auto); poll = null; unflood(); head(); };
  const placed = (p, quiet) => { clearInterval(poll); last = `${p.barcode} נכנסה לכלוב ${p.cage.num}`; if (quiet) return close(); beep(true); flood('done', `<div class="grow"></div>${TICK}<span class="t2" style="font-size:44px">נכנסה לכלוב ${p.cage.num}</span><span class="t3 soft">אפשר לסרוק את הבאה</span><div class="grow"></div>`); auto = setTimeout(close, 1300); };
  const wrong = (p) => { beep(false); speak(`כלוב לא נכון. תעביר לכלוב ${p.cage.num}`); const f = flood('bad', `<span class="t2" style="font-size:48px">כלוב לא נכון</span><span class="t3">החבילה הונחה בכלוב ${p.wrong.num}, ${esc(p.wrong.name)}</span><div class="ring white">${ringSvg(12, 12, '#1238e0', '', '')}<b>${p.cage.num}</b></div><span class="t2" style="font-size:36px">תעביר לכלוב ${p.cage.num}, ${esc(p.cage.name)}</span><span class="t3">האור שם עדיין דולק</span><div class="grow"></div><button class="big" id="mv">העברתי</button>`); $('#mv', f).onclick = async () => { try { placed(await api(`/parcel/${p.id}/placed`, {})); } catch (e) { alert(say(e)); } }; };
  const handle = async (raw, again) => {
    const turn = ++now; clearInterval(poll); clearTimeout(auto);
    const item = { code: clean(raw), cid: uid(), pallet: pal?.id, again }; let d;
    try { if (down && store.get('sc_off')?.boxes[item.code]) throw new Error('offline'); d = await api('/scan', item, 9000); }
    catch (e) { if (e.message !== 'offline') { if (e.message === 'signed_out') return; beep(false); last = say(e); const f = flood('aside', `<div class="grow"></div><span class="t2">סרוק שוב</span><span class="t3">${esc(say(e))}</span><div class="grow"></div><button class="big">הבנתי</button>`); $('button', f).onclick = close; cam.last = ''; return; } d = offlineScan(item); }
    if (turn !== now || !$('#cam')) return;
    const p = d.parcel;
    if (d.result === 'offline') { beep(false); speak('אין חיבור. שים בצד'); const f = flood('aside', `<span class="t1">אין אינטרנט</span>${BOX}<span class="t2">שים בצד</span><span class="t3">החבילה לא ברשימה השמורה. סרוק אותה שוב כשהחיבור יחזור.</span><div class="grow"></div><button class="big">הבנתי</button>`); $('button', f).onclick = close; cam.last = ''; return; }
    if (d.result === 'already') { beep(false); last = 'כבר נקלטה'; const f = flood('aside', `<span class="t1">כבר נקלטה</span><div class="ring">${ringSvg(12, 12, '#fff', '', '#2b3138')}<b>${p.cage.num}</b></div><span class="t2">${esc(p.cage.name)}</span><span class="t3">חבילה ${esc(p.barcode)} רשומה בכלוב ${p.cage.num}</span><div class="grow"></div><button class="big">הבנתי</button>`); $('button', f).onclick = close; return; }
    if (d.result === 'was_out') { beep(false); const f = flood('aside', `<div class="grow"></div><span class="t2">כבר יצאה</span><span class="t3">חבילה ${esc(p.barcode)} יצאה עם נהג. היא חזרה למחסן?</span><div class="grow"></div><button class="big" id="y">חזרה, לקלוט שוב</button><button class="thin" id="n">ביטול</button>`); $('#y', f).onclick = () => run(raw, true); $('#n', f).onclick = close; return; }
    count++; if (pal) pal.counted++;
    if (d.result === 'aside') { beep(false); speak('שים בצד'); last = `${p.barcode} בצד`; const f = flood('aside', `<span class="t1">אל תשים בכלוב</span>${BOX}<span class="t2">שים בצד</span><span class="t3">${p.reason === 'no_cage' ? 'אין כלוב ל' + esc(p.town) : 'החבילה לא נמצאה ב־LionWheel'}</span><span class="t3">חבילה ${esc(p.barcode)}. המנהל כבר רואה אותה.</span><div class="grow"></div>${me.ai && p.reason !== 'no_cage' ? '<button class="thin" id="ph">צילום התווית</button>' : ''}<button class="big" id="k">שמתי בצד</button>`); $('#k', f).onclick = close; const ph = $('#ph', f); if (ph) ph.onclick = () => { close(); photo(); }; return; }
    beep(true); speak(`כלוב ${p.cage.num}, ${p.cage.name}`);
    const lit = p.status === 'lit';
    const f = flood('', `<span class="t1">שים בכלוב</span><div class="ring ${String(p.cage.num).length > 2 ? 'long' : ''}">${ringSvg()}<b>${p.cage.num}</b></div><span class="t2">${esc(p.cage.name)}</span><span class="t3">${esc(p.town)}, חבילה ${esc(p.barcode)}</span><div class="grow"></div><span class="t3">${lit ? 'האור על הכלוב דולק. מחכה להנחה.' : down ? 'נשמר בטלפון' : ''}</span>${lit ? '' : '<button class="big" id="nx">הבאה</button>'}${p.id ? '<button class="thin" id="cx">ביטול הסריקה</button>' : ''}${lit ? '<button class="thin" id="hand">שמתי, האור לא הגיב</button>' : ''}`);
    last = `${p.barcode} לכלוב ${p.cage.num}`;
    if ($('#nx', f)) { $('#nx', f).onclick = close; auto = setTimeout(close, 4000); }
    if ($('#cx', f)) $('#cx', f).onclick = async () => { try { await api(`/parcel/${p.id}/cancel`, {}); count--; if (pal) pal.counted--; last = 'הסריקה בוטלה'; cam.last = ''; close(); } catch (e) { alert(say(e)); } };
    if (lit) {
      $('#hand', f).onclick = async () => { try { placed(await api(`/parcel/${p.id}/placed`, {})); } catch (e) { alert(say(e)); } };
      let was = null;
      poll = setInterval(async () => { const q = await api('/parcel/' + p.id).catch(() => null); if (!q || turn !== now || !poll) return; if (q.status === 'in') return placed(q); const w = q.wrong?.id ?? null; if (w !== was) { was = w; if (w) wrong(q); } }, 600);
      timers.push(poll);
    }
  };
  const run = (raw, again) => { chain = chain.then(() => handle(raw, again)).catch((e) => { console.error(e); close(); }); return chain; };
  onCode = (v) => { const c = cageLink(v); if (c) return driver(c); run(v); };
  function menu() {
    const d = dialog('עוד', `<button type="button" id="m1">${pal ? 'סגירת המשטח' : 'משטח חדש, בדיקת חוסרים'}</button>${me.ai ? '<button type="button" id="m2">צילום תווית או מספר בכתב יד</button>' : ''}<button type="button" id="m3">העמסה מכלוב</button><button type="button" id="m4">${store.get('sc_mute') ? 'הפעלת קול' : 'השתקת קול'}</button>${me.user.role === 'manager' ? '<button type="button" id="m6">חזרה למסך המנהל</button>' : ''}<button type="button" id="m5">החלפת עובד</button>`);
    $('#m1', d).onclick = () => { closeDlg(); pal ? closePal() : openPal(); };
    if (me.ai) $('#m2', d).onclick = () => { closeDlg(); photo(); };
    $('#m3', d).onclick = () => { closeDlg(); driver(); };
    $('#m4', d).onclick = () => { store.set('sc_mute', !store.get('sc_mute')); closeDlg(); };
    if ($('#m6', d)) $('#m6', d).onclick = () => { closeDlg(); office(); };
    $('#m5', d).onclick = () => { closeDlg(); out(); };
  }
  const openPal = () => dialog('משטח חדש', `<label>כמה ארגזים אמורים להיות?<input name="expected" type="number" inputmode="numeric" min="1" max="5000" required style="font-size:28px;min-height:68px"></label><label>שם או מספר המשטח<input name="name" maxlength="40"></label>`, 'התחלת ספירה', async (v) => { pal = await api('/pallets', { name: v.name, expected: Number(v.expected) }); closeDlg(); head(); });
  const closePal = async () => {
    try {
      const d = await api(`/pallets/${pal.id}/close`, {}); pal = null; head(); const ok = d.missing <= 0; beep(ok);
      if (d.missing > 0) speak(`חסרים ${d.missing} ארגזים`);
      const f = flood(d.missing ? 'bad' : 'done', `<div class="grow"></div>${d.missing ? '' : TICK}<span class="t2">${d.missing > 0 ? (d.missing === 1 ? 'חסר ארגז אחד' : `חסרים ${d.missing} ארגזים`) : d.missing < 0 ? `${-d.missing} ארגזים מיותרים` : 'המשטח שלם'}</span><span class="t3">${esc(d.name)}: ${d.counted} מתוך ${d.expected}</span>${d.list.length ? `<div style="width:100%;text-align:start">${d.list.map((x) => `<div class="row t3" style="border-top:1px solid #fff;padding:8px 0"><span>${esc(x.town)}</span><span>${esc(x.barcode)}</span></div>`).join('')}</div>` : ''}<div class="grow"></div><button class="big">סגירה</button>`);
      $('button', f).onclick = close;
    } catch (e) { alert(say(e)); }
  };
  function photo() {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.capture = 'environment';
    i.onchange = async () => {
      if (!i.files[0]) return; flood('aside', '<div class="grow"></div><span class="t2">קורא את התמונה</span><div class="grow"></div>');
      try {
        const d = await api('/label', { image: await shrink(i.files[0]) }, 45000); close();
        if (d.known) return run(d.code);
        dialog('לבדוק מול התווית', `<p>החבילה לא נמצאה במערכת. אם הפרטים נכונים, אפשר להוסיף אותה.</p><label>מספר<input name="code" required value="${esc(d.code)}"></label><label>עיר<input name="town" required value="${esc(d.town)}"></label>`, 'הוספה וסריקה', async (v) => { await api('/parcel', v); closeDlg(); run(v.code); });
      } catch (e) { close(); alert(say(e)); }
    };
    i.click();
  }
  // resume an open pallet after a restart
  if (!pal) api('/pallets').then((l) => { const o = l.find((x) => !x.closed_at && x.id === store.get('sc_pal')); if (o) { pal = o; head(); } }).catch(() => {});
  every(4000, () => { store.set('sc_pal', pal?.id ?? null); });
}
async function shrink(file) { const b = await createImageBitmap(file), k = Math.min(1, 1500 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.88).split(',')[1]; }

// ---- driver / loading ----
async function driver(id) {
  if (location.search) history.replaceState(null, '', '/');
  const exit = () => (me.user.role === 'driver' ? out() : home());
  let cages; try { cages = await api('/cages'); } catch (e) { show(`<h1>${esc(say(e))}</h1><button class="big go" id="r">ניסיון נוסף</button>`); $('#r').onclick = () => driver(id); return; }
  const own = cages.filter((c) => c.mine);
  if (!id && me.user.role === 'driver' && own.length === 1) id = own[0].id;
  if (id) return cage(id, exit);
  const list = own.length && me.user.role === 'driver' ? own : cages;
  const r = show(`<h1>איזה כלוב?</h1><div style="display:grid;gap:10px">${list.map((c) => `<button class="big" data-c="${c.id}" style="justify-content:space-between"><span>${c.num}. ${esc(c.name)}</span><span>${c.n}</span></button>`).join('') || '<p>עוד אין כלובים.</p>'}</div><div class="grow"></div><button id="x">${me.user.role === 'driver' ? 'יציאה' : 'חזרה'}</button>`);
  $$('[data-c]', r).forEach((b) => { b.onclick = () => cage(+b.dataset.c, exit); }); $('#x').onclick = exit;
  onCode = (v) => { const c = cageLink(v); if (c) cage(c, exit); };
}
async function cage(id, exit) {
  let d; try { d = await api('/cage/' + id); } catch (e) { const r = show(`<h1>${esc(say(e))}</h1><button class="big go" id="r">חזרה</button>`); $('#r', r).onclick = exit; return; }
  const c = d.cage;
  if (d.pull) return taking(id, d, exit);
  const list = d.parcels.filter((p) => p.status === 'in'), wait = d.parcels.length - list.length;
  const r = show(`<div class="head"><span class="num">${c.num}</span><div><h1>${esc(c.name)}</h1><span>${list.length ? (list.length === 1 ? 'חבילה אחת מחכה' : list.length + ' חבילות מחכות') : 'הכלוב ריק'}</span></div></div>
    <div class="list" tabindex="0" aria-label="החבילות בכלוב">${list.map((p) => `<div><span><b>${esc(p.town)}</b>${p.address || p.recipient ? `<br><span class="soft">${esc([p.address, p.recipient].filter(Boolean).join(', '))}</span>` : ''}</span><span class="soft">${esc(p.barcode)}</span></div>`).join('')}</div>${wait ? `<p class="soft">עוד ${wait} בדרך לכלוב, עדיין לא הונחו</p>` : ''}
    <button class="big go" id="s" ${list.length ? '' : 'disabled'}>להוציא את כולן</button><button id="x">חזרה</button>`);
  $('#s', r).onclick = async (e) => { e.target.disabled = true; try { taking(id, await api(`/cage/${id}/start`, {}), exit); } catch (x) { alert(say(x)); e.target.disabled = false; } };
  $('#x', r).onclick = exit;
  every(3000, async () => { const n = await api('/cage/' + id).catch(() => null); if (n && r.isConnected && (n.pull || n.parcels.length !== d.parcels.length)) cage(id, exit); });
}
function taking(id, d, exit) {
  const c = d.cage, r = show(`<div class="grow"></div>`); let st = d, busy = false;
  const usePole = () => st.cage.pole;
  document.body.style.background = 'var(--go)';
  r.style.color = '#fff'; r.style.alignItems = 'center'; r.style.textAlign = 'center';
  r.innerHTML = `<span class="t1" style="font-weight:700">הוצא חבילה אחר חבילה</span><span class="t3" id="how"></span><div class="ring" id="ring"></div><div class="cam" id="cam" style="width:100%;border-radius:10px">${FRAME}<p>סרוק כל חבילה לפני שהיא עולה</p></div><div class="grow"></div><button class="link" id="c1" style="color:#fff">הפעלת מצלמה</button><button class="big" id="fin">סיימתי</button>`;
  const back = () => { document.body.style.background = ''; };
  const draw = () => {
    const p = st.pull; if (!p) return;
    $('#ring', r).innerHTML = ringSvg(Math.min(p.expected, 40), Math.round(p.counted / p.expected * Math.min(p.expected, 40))) + `<b style="font-size:min(30vw,130px,16vh)">${p.counted}</b><span>מתוך ${p.expected} יצאו</span>`;
    $('#how', r).textContent = `כלוב ${c.num}, ${c.name}. ` + (usePole() ? 'העמוד סופר לבד.' : 'סרוק כל חבילה.');
    $('#cam', r).hidden = $('#c1', r).hidden = usePole();
  };
  draw();
  const finish = async (force) => {
    if (busy) return; busy = true;
    try {
      const x = await api(`/cage/${id}/finish`, { force }); cam.stop();
      if (x.result === 'gap') {
        const p = x.state.pull, m = p.expected - p.counted; beep(false); speak(m === 1 ? 'חסרה חבילה אחת' : `חסרות ${m} חבילות`);
        const f = flood('bad', `<div class="grow"></div><span class="t2">${m === 1 ? 'חסרה יציאה של חבילה אחת' : `חסרה יציאה של ${m} חבילות`}</span><span class="t3">נספרו ${p.counted} מתוך ${p.expected}. בדוק אם נשארה חבילה בכלוב ${c.num}.</span><div class="grow"></div><button class="big" id="b1">נשארה, אני מוציא</button><button class="thin" id="b2" style="min-height:68px;font-size:21px;font-weight:700">הכלוב ריק, הכול אצלי</button><span class="t3">המנהל יראה שהפער אושר ידנית</span>`);
        $('#b1', f).onclick = async () => { try { st = await api(`/cage/${id}/start`, {}); unflood(); draw(); } catch (e) { alert(say(e)); } };
        $('#b2', f).onclick = () => finish(true);
      } else {
        const n = st.pull?.expected; beep(true); back();
        const f = flood('done', `<div class="grow"></div>${TICK}<span class="t2" style="font-size:44px">${n === 1 ? 'חבילה אחת יצאה' : n + ' חבילות יצאו'}</span><span class="t3 soft">ממשיכים לסרוק ב־LionWheel כרגיל</span><div class="grow"></div><button class="big">סגירה</button>`);
        $('button', f).onclick = exit;
      }
    } catch (e) { alert(say(e)); } finally { busy = false; }
  };
  $('#fin', r).onclick = () => finish(false);
  $('#c1', r).onclick = () => cam.start($('#cam', r));
  onCode = async (v) => {
    if (cageLink(v) || busy) return;
    try {
      const x = await api(`/cage/${id}/scan`, { code: clean(v), cid: uid() }); if (x.state) st = x.state; draw();
      if (x.result === 'ok') { beep(true); return; }
      if (x.result === 'already') { beep(true); return; }
      beep(false); const p = x.parcel; speak(x.result === 'wrong' ? `עצור. ${p.cage ? 'החבילה של כלוב ' + p.cage.num : 'החבילה לא מהכלוב הזה'}` : 'חבילה לא מוכרת');
      const f = flood('bad', `<div class="grow"></div><span class="t2">עצור, אל תעמיס</span><span class="t3">${p?.cage ? `החבילה שייכת לכלוב ${p.cage.num}, ${esc(p.cage.name)}` : 'החבילה לא רשומה בכלוב הזה'}</span><div class="grow"></div><button class="big">הורדתי אותה</button>`); $('button', f).onclick = unflood;
    } catch (e) { beep(false); alert(say(e)); }
  };
  every(700, async () => { if (isFlood() || busy) return; const n = await api('/cage/' + id).catch(() => null); if (!n || !r.isConnected) return; if (n.pull && n.pull.counted > st.pull.counted) beep(true); if (n.pull) { st = n; draw(); } });
  const mo = new MutationObserver(() => { if (!r.isConnected) { back(); mo.disconnect(); } }); mo.observe($('#app'), { childList: true });
}

// ---- small dialog ----
const closeDlg = () => { const d = $('#dlg'); if (d.open) d.close(); };
function dialog(title, body, ok, fn) {
  const d = $('#dlg'); closeDlg();
  d.innerHTML = `<form><h2>${esc(title)}</h2>${body}<p class="err" role="alert" ${ok ? '' : 'hidden'}></p>${ok ? `<button class="go" type="submit">${esc(ok)}</button>` : ''}<button type="button" class="link" data-x>סגירה</button></form>`;
  $('[data-x]', d).onclick = closeDlg; if (ok) onForm($('form', d), fn); else $('form', d).onsubmit = (e) => e.preventDefault();
  d.showModal(); return d;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && cam.on) navigator.wakeLock?.request('screen').then((w) => { cam.wake = w; }).catch(() => {}); });
addEventListener('load', boot);
