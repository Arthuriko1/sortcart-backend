// End-to-end test of the floor rules through the real HTTP server. Run: npm test
const http = require('http');
const { build } = require('../server');
let bad = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + JSON.stringify(x))); if (!c) bad++; };
(async () => {
  let lwDown = false; const lwCalls = [];
  const tasks = [['A1', 'תל-אביב יפו'], ['A2', 'ת"א'], ['A3', 'קריית גת'], ['A4', 'אילת'], ['A5', 'אשדוד'], ['A6', 'אשדוד']].map(([code, destination_city], i) => ({ id: 900 + i, code, destination_city, wp_order_id: 'W' + i }));
  const LW = http.createServer((q, r) => { lwCalls.push(q.method + ' ' + q.url); if (lwDown) { r.statusCode = 500; return r.end('{}'); } r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ tasks })); }).listen(0);
  const lwUrl = 'http://localhost:' + LW.address().port + '/api/v1';
  const { app, db } = await build({ OLD_PUCK_CAGE: '3', LIONWHEEL_KEY: 'server-key', LIONWHEEL_BASE: lwUrl, SETUP_CODE: 'set-me', APP_SECRET: 's', LW_HOSTS: new URL(lwUrl).host });
  const S = app.listen(0), base = 'http://localhost:' + S.address().port + '/api';
  const client = () => { let jar = {}; const f = async (p, body, h = {}) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie: Object.entries(jar).map((e) => e.join('=')).join('; '), ...h }, body: body && JSON.stringify(body) }); for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split(/=(.*)/s); jar[k] = v; } return { s: r.status, d: await r.json() }; }; f.jar = () => ({ ...jar }); f.set = (j) => { jar = j; }; return f; };
  const boss = client();
  ok('setup needs the code', (await boss('/setup', { code: 'x', warehouse: 'W', name: 'רונית', pass: 'longpass1' })).s === 403);
  ok('setup', (await boss('/setup', { code: 'set-me', warehouse: 'מחסן א', name: 'רונית', pass: 'longpass1' })).s === 200);
  ok('nobody gets in without signing in', (await client()('/live')).s === 401);
  for (const [name, role, pass] of [['יוסי', 'worker', '1111'], ['דנה', 'worker', '2222'], ['אבי', 'driver', '3333'], ['משה', 'driver', '4444']]) await boss('/users', { name, role, pass });
  ok('pin must be 4 digits', (await boss('/users', { name: 'ז', role: 'worker', pass: '12' })).d.error === 'bad_pin');
  const T = (await boss('/team')).d, id = (n) => T.users.find((u) => u.name === n).id;
  const enter = async (n, pass) => { const c = client(); await c('/pair', { code: T.join_code }); const r = await c('/login', { id: id(n), pass }); c.r = r; return c; };
  const yosi = await enter('יוסי', '1111'), dana = await enter('דנה', '2222'), avi = await enter('אבי', '3333'), moshe = await enter('משה', '4444');
  ok('worker signed in', yosi.r.s === 200); ok('worker cannot open the office', (await yosi('/live')).s === 403); ok('driver cannot sort', (await avi('/scan', { code: 'A1' })).s === 403);
  const forged = client(); forged.set({ sc_ses: yosi.jar().sc_ses.replace(/^./, 'x') }); ok('changed cookie refused', (await forged('/pallets')).s === 401);
  const guess = client(); await guess('/pair', { code: T.join_code }); let g; for (let i = 0; i < 6; i++) g = await guess('/login', { id: id('משה'), pass: '0000' }); ok('guessing a PIN locks it', g.d.error === 'locked', g);
  ok('uses the LionWheel key already on the server', (await boss('/team')).d.lw === true && (await boss('/team/lionwheel', { base: lwUrl, key: '' })).s === 200 && lwCalls.some((x) => x.includes('server-key')));
  ok('LionWheel address is limited', (await boss('/team/lionwheel', { base: 'http://169.254.169.254/x', key: 'k' })).d.error === 'bad_address');
  ok('LionWheel connects', (await boss('/team/lionwheel', { base: lwUrl, key: 'secret-key' })).s === 200);
  ok('key is stored encrypted', !(await db.one('select lw_key from warehouses')).lw_key.includes('secret'));
  ok('town in two cages is refused', (await boss('/map/import', { rows: [{ town: 'אשדוד', cage: 'א' }, { town: 'אשדוד', cage: 'ב' }] })).s === 409);
  ok('cage list loads', (await boss('/map/import', { rows: [['תל אביב', 'מרכז', 1], ['אשדוד', 'דרום', 2], ['קרית גת', 'דרום', 2], ['חיפה', 'צפון', 3]].map(([town, cage, num]) => ({ town, cage, num })) })).d.cages === 3);
  const map = (await boss('/map')).d.cages, C = (n) => map.find((c) => c.num === n).id;
  let r = await yosi('/scan', { code: 'a1', cid: '1' }); ok('no pole: goes straight in', r.d.parcel.status === 'in' && r.d.parcel.cage.num === 1, r.d);
  r = await yosi('/scan', { code: 'A1', cid: '1' }); ok('same message twice counts once', r.d.result === 'ok');
  ok('second scan: already', (await yosi('/scan', { code: 'A1', cid: '2' })).d.result === 'already');
  ok('ת"א is תל אביב', (await yosi('/scan', { code: 'A2' })).d.parcel.cage.num === 1); ok('קריית גת is קרית גת', (await yosi('/scan', { code: 'A3' })).d.parcel.cage.num === 2);
  r = await yosi('/scan', { code: 'A4' }); ok('no cage: aside', r.d.result === 'aside' && r.d.parcel.reason === 'no_cage');
  ok('unknown: aside', (await yosi('/scan', { code: 'ZZ' })).d.parcel.reason === 'not_found');
  lwDown = true; ok('LionWheel down is an error, not "unknown"', (await yosi('/scan', { code: 'A5' })).d.error === 'lionwheel_down'); lwDown = false;
  await boss('/towns', { town: 'אילת', cage: C(2) }); ok('after assigning the town it can be scanned', (await yosi('/scan', { code: 'A4' })).d.parcel.cage.num === 2);
  // poles
  const pole = async (n) => { const k = (await boss(`/cages/${C(n)}/pole`, {})).d.key, c = client(); return { st: async () => (await c('/pole', null, { 'X-Pole-Key': k })).d, ev: async (type, x = {}) => (await c('/pole', { type, ...x }, { 'X-Pole-Key': k })).d.result, old: (p) => c(p, null, { 'X-App-Key': k }) }; };
  const p1 = await pole(1), p2 = await pole(2), p3 = await pole(3); await Promise.all([p1.st(), p2.st(), p3.st()]);
  ok('wrong pole key refused', (await client()('/pole', null, { 'X-Pole-Key': 'nope' })).s === 401);
  r = await yosi('/scan', { code: 'A5' }); ok('pole: waits for the box', r.d.parcel.status === 'lit'); ok('only the right lamp is on', (await p2.st()).mode === 'lit' && (await p1.st()).mode === 'off' && (await p3.st()).mode === 'off');
  ok('wrong cage noticed', await p3.ev('in', { id: 'e1' }) === 'wrong'); ok('wrong is red, right stays on', (await p3.st()).mode === 'red' && (await p2.st()).mode === 'lit');
  ok('repeated pole message ignored', await p3.ev('in', { id: 'e1' }) === 'wrong' && (await db.one(`select count(*)::int n from events where type='wrong_cage'`)).n === 1);
  ok('office sees it', (await boss('/live')).d.alerts.some((a) => a.kind === 'wrong'));
  ok('taking it out clears red', await p3.ev('out') === 'cleared' && (await p3.st()).mode === 'off'); ok('then placed', await p2.ev('in') === 'placed' && (await p2.st()).mode === 'off');
  ok('old puck firmware still works', (await p2.old('/puck/cmd/2')).d.lit === false);
  ok('puck already programmed works without a key', (await client()('/puck/cmd/REHOVOT')).d.lit === false); await yosi('/scan', { code: 'OLD' }); await boss('/manifest', { rows: [{ barcode: 'H1', town: 'חיפה' }] }); await yosi('/scan', { code: 'H1' });
  ok('and lights for its cage', (await client()('/puck/cmd/REHOVOT')).d.lit === true); await client()('/puck/placed/REHOVOT'); ok('and reports placed', (await db.one(`select status from parcels where barcode='H1'`)).status === 'in');
  // several people at the same moment
  const rows = Array.from({ length: 60 }, (_, i) => ({ barcode: 'M' + i, town: i % 2 ? 'חיפה' : 'תל אביב', pallet: 'P7' })); ok('list loads and names missing towns', (await boss('/manifest', { rows: [...rows, { barcode: 'Q', town: 'מטולה' }] })).d.lost[0] === 'מטולה');
  const res = await Promise.all(rows.slice(0, 40).map((x, i) => (i % 2 ? yosi : dana)('/scan', { code: x.barcode, offline: true }))); ok('40 scans at once, none lost', res.every((x) => x.d.result === 'ok') && (await db.one(`select count(*)::int n from parcels where barcode like 'M%' and status='in'`)).n === 40);
  const dup = await Promise.all([yosi, dana, yosi, dana].map((c) => c('/scan', { code: 'M41', offline: true }))); ok('same box by two people counts once', dup.filter((x) => x.d.result === 'ok').length === 1);
  // pallet
  const pal = (await yosi('/pallets', { name: 'P7', expected: 5 })).d; for (const x of rows.slice(42, 45)) await yosi('/scan', { code: x.barcode, pallet: pal.id, offline: true });
  r = (await yosi(`/pallets/${pal.id}/close`, {})).d; ok('pallet: 2 missing, with names', r.missing === 2 && r.list.length > 0 && !r.list.some((x) => x.barcode === 'M42'), r);
  // driver, counted by the pole
  await boss('/cages', { id: C(2), num: 2, name: 'דרום', driver_id: id('אבי'), towns: ['אשדוד', 'קרית גת', 'אילת'] }); ok('another driver is refused', (await moshe(`/cage/${C(2)}`)).s === 403);
  r = (await avi(`/cage/${C(2)}/start`, {})).d; ok('driver sees 3', r.pull.expected === 3, r); await p2.ev('out'); await p2.ev('out'); ok('pole counts 2 of 3', (await p2.st()).counted === 2);
  ok('finishing early is stopped', (await avi(`/cage/${C(2)}/finish`, {})).d.result === 'gap'); ok('office sees the gap', (await boss('/live')).d.alerts.some((a) => a.kind === 'gap' && a.counted === 2));
  await avi(`/cage/${C(2)}/start`, {}); await p2.ev('out'); ok('third leaves, all out', (await avi(`/cage/${C(2)}/finish`, {})).d.result === 'done' && (await db.one(`select count(*)::int n from parcels where cage_id=$1 and status='out'`, [C(2)])).n === 3);
  // loading without a pole: every box is checked by scanning
  await db.run('update cages set pole_seen=null'); const n1 = (await yosi(`/cage/${C(1)}/start`, {})).d.pull.expected; ok('wrong box is stopped', (await yosi(`/cage/${C(1)}/scan`, { code: 'M1' })).d.result === 'wrong');
  r = (await yosi(`/cage/${C(1)}/scan`, { code: 'A1' })).d; ok('right box counts', r.result === 'ok' && r.state.pull.counted === 1); await yosi(`/cage/${C(1)}/finish`, {});
  const stay = r.state.parcels.find((p) => p.barcode === 'M0').id; await boss(`/cage/${C(1)}/finish`, { stay: [stay] }); ok('manager keeps one, rest are out', (await db.one(`select count(*)::int n from parcels where cage_id=$1 and status='in'`, [C(1)])).n === 1 && n1 > 5);
  ok('returned box asks first', (await yosi('/scan', { code: 'A1' })).d.result === 'was_out'); ok('and can come back', (await yosi('/scan', { code: 'A1', again: true })).d.result === 'ok');
  const rep = (await boss('/report')).d, sum = (k) => rep.cages.reduce((a, c) => a + c[k], 0); ok('report adds up', sum('received') === sum('out') + sum('stayed') && sum('caught') === 2 && rep.shortages.length === 1, rep);
  ok('history of a box', (await boss(`/parcels/${(await db.one(`select id from parcels where barcode='A5'`)).id}/log`)).d.map((e) => e.type).join() === 'scanned,wrong_cage,placed,out');
  // another customer sees nothing
  const b2 = client(); await b2('/setup', { code: 'set-me', warehouse: 'מחסן ב', name: 'גיל', pass: 'longpass2' }); ok('second warehouse is empty and separate', (await b2('/parcels?q=')).d.length === 0 && (await b2(`/cage/${C(1)}`)).s === 404 && (await b2(`/parcels/${stay}/log`)).d.length === 0);
  await boss(`/users/${id('דנה')}/delete`, {}); ok('removed worker is out at once', (await dana('/pallets')).s === 401);
  ok('LionWheel was only read', lwCalls.length > 0 && lwCalls.every((x) => x.startsWith('GET ')));
  console.log(bad ? `\n${bad} FAILED` : '\nALL PASS'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
