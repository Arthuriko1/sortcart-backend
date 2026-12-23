// SortCart: one server for the phones, the poles and the office.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { open } = require('./db');
const F = require('./floor');
const O = require('./outside');
const D = require('./demo');

const PROD = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
const TZ = 'Asia/Jerusalem';
const TODAY = `(now() at time zone '${TZ}')::date`;
const dayOf = (c) => `(${c} at time zone '${TZ}')::date`;

class Oops extends Error { constructor(status, code) { super(code); this.status = status; } }
const need = (v, code = 'missing') => { if (!v) throw new Oops(400, code); return v; };
const str = (v, max = 80) => String(v ?? '').trim().slice(0, max);
const codeOf = (v) => str(v).toUpperCase();
const int = (v) => { const n = Number(v); return Number.isInteger(n) ? n : null; };

// ---- passwords and signed cookies ----
const scrypt = (p, salt) => new Promise((ok, no) => crypto.scrypt(p, salt, 32, (e, k) => (e ? no(e) : ok(k))));
async function hash(p) { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + (await scrypt(p, s)).toString('hex'); }
async function matches(p, h) { const [s, k] = h.split(':'); return crypto.timingSafeEqual(await scrypt(String(p), Buffer.from(s, 'hex')), Buffer.from(k, 'hex')); }
const joinCode = () => Array.from(crypto.randomBytes(8), (b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
const passOk = (role, p) => (role === 'manager' ? /^.{8,100}$/ : /^\d{4}$/).test(String(p ?? ''));

async function build(opts = {}) {
  const env = { ...process.env, ...opts };
  if (PROD && (!env.APP_SECRET || !env.DATABASE_URL || !env.SETUP_CODE)) throw new Error('Set APP_SECRET, DATABASE_URL and SETUP_CODE first');
  if (env.ANTHROPIC_API_KEY === 'none') env.ANTHROPIC_API_KEY = '';
  const SECRET = env.APP_SECRET || 'dev-only-secret';
  const db = await open(env.DATABASE_URL);
  const sign = (o) => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return b + '.' + crypto.createHmac('sha256', SECRET).update(b).digest('base64url'); };
  const read = (t) => {
    const [b, s] = String(t || '').split('.'); if (!s) return null;
    const good = crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
    if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
    const o = JSON.parse(Buffer.from(b, 'base64url')); return o.exp > Date.now() ? o : null;
  };
  const cookie = (res, name, val, days) => res.append('Set-Cookie', `${name}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${PROD ? '; Secure' : ''}`);
  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/; */).map((c) => c.split(/=(.*)/s).slice(0, 2)).filter((c) => c[0]));

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'" });
    next();
  });
  app.get('/healthz', async (req, res) => { await db.one('select 1 ok'); res.json({ ok: true }); });
  // All files sit in one folder, so only these are ever sent to a browser. Server files are not on the list.
  const WEB = ['index.html', 'style.css', 'towns.js', 'app.js', 'office.js', 'sw.js', 'manifest.webmanifest', 'icon.svg', 'zxing.js', 'xlsx.js', 'qr.js'];
  app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html'), { maxAge: 0 }));
  for (const f of WEB) app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, f), { maxAge: 0 }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // only JSON bodies are accepted, so another website can't submit a form here
  app.use('/api', (req, res, next) => (req.method === 'POST' && !req.is('json') && !req.headers['x-pole-key'] && !req.headers['x-app-key'] ? res.status(415).json({ error: 'json_only' }) : next()));
  app.use('/api/label', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '3mb' }));

  // slow down guessing
  const hits = new Map();
  setInterval(() => hits.clear(), 60000).unref();
  const calm = (max) => (req, res, next) => { const k = req.ip + req.path, n = (hits.get(k) || 0) + 1; hits.set(k, n); return n > max ? res.status(429).json({ error: 'slow_down' }) : next(); };

  // ---- setup, pairing, sign in ----
  const pair = (res, wh) => cookie(res, 'sc_dev', sign({ wh, exp: Date.now() + 365 * 864e5 }), 365);
  const enter = (res, u) => cookie(res, 'sc_ses', sign({ uid: u.id, ver: u.ver, exp: Date.now() + (u.role === 'manager' ? 7 : 1) * 864e5 }), u.role === 'manager' ? 7 : 1);
  const who = async (req) => {
    const s = read(cookies(req).sc_ses); if (!s) return null;
    const u = await db.one('select * from users where id=$1 and active', [s.uid]);
    return u && u.ver === s.ver ? u : null;
  };
  const people = (wh) => db.all('select id,name,role from users where wh=$1 and active order by role desc, name', [wh]);

  app.get('/api/me', async (req, res) => {
    const u = await who(req);
    const dev = read(cookies(req).sc_dev);
    const wh = u?.wh || dev?.wh;
    const w = wh && await db.one('select id,name from warehouses where id=$1', [wh]);
    if (!w) return res.json({ setup: !(await db.one('select 1 from warehouses limit 1')) });
    if (!u) return res.json({ warehouse: w.name, people: await people(w.id) });
    const n = await db.one(`select count(*)::int n from parcels where wh=$1 and user_id=$2 and ${dayOf('scanned_at')}=${TODAY}`, [u.wh, u.id]);
    res.json({ warehouse: w.name, user: { id: u.id, name: u.name, role: u.role }, today: n.n, ai: !!env.ANTHROPIC_API_KEY });
  });
  const newWarehouse = async (name, manager, pass) => {
    const w = await db.one('insert into warehouses(name,join_code) values($1,$2) returning *', [name, joinCode()]);
    const u = await db.one(`insert into users(wh,name,role,pass) values($1,$2,'manager',$3) returning *`, [w.id, manager, await hash(pass)]);
    return { w, u };
  };
  app.post('/api/setup', calm(10), async (req, res) => {
    const b = req.body || {};
    if (!env.SETUP_CODE || str(b.code) !== env.SETUP_CODE) throw new Oops(403, 'wrong_code');
    if (!passOk('manager', b.pass)) throw new Oops(400, 'weak_pass');
    const { w, u } = await newWarehouse(need(str(b.warehouse)), need(str(b.name, 40)), b.pass);
    pair(res, w.id); enter(res, u); res.json({ ok: true });
  });
  app.post('/api/pair', calm(10), async (req, res) => {
    const w = await db.one('select id from warehouses where join_code=$1', [codeOf(req.body?.code)]);
    if (!w) throw new Oops(403, 'wrong_code');
    pair(res, w.id); res.json({ ok: true });
  });
  app.post('/api/login', calm(30), async (req, res) => {
    const dev = read(cookies(req).sc_dev); if (!dev) throw new Oops(403, 'not_paired');
    const u = await db.one('select *, locked_until > now() as locked from users where id=$1 and wh=$2 and active', [int(req.body?.id), dev.wh]);
    if (!u) throw new Oops(403, 'wrong_pass');
    if (u.locked) throw new Oops(429, 'locked');
    if (!(await matches(req.body.pass, u.pass))) {
      await db.run(`update users set fails=case when fails>=4 then 0 else fails+1 end, locked_until=case when fails>=4 then now()+interval '5 minutes' else null end where id=$1`, [u.id]);
      throw new Oops(403, 'wrong_pass');
    }
    await db.run('update users set fails=0, locked_until=null, last_at=now() where id=$1', [u.id]);
    enter(res, u); res.json({ role: u.role });
  });
  app.post('/api/logout', (req, res) => { cookie(res, 'sc_ses', '', 0); res.json({ ok: true }); });

  // ---- poles (key per pole, no cookies) ----
  const poleAuth = async (req, res, next) => {
    const k = str(req.headers['x-pole-key'] || req.headers['x-app-key'], 100);
    const c = k && await db.one(F.CAGE + ' where c.pole_key=$1 and c.active', [k]);
    if (!c) return res.status(401).json({ error: 'wrong_pole_key' });
    if (!c.pole_seen || Date.now() - new Date(c.pole_seen) > 4000) await db.run('update cages set pole_seen=now() where id=$1', [c.id]);
    req.cage = c; next();
  };
  app.get('/api/pole', poleAuth, async (req, res) => {
    const l = await F.lamp(db, req.cage);
    const p = l.mode === 'pull' ? await db.one(`select expected,counted from pulls where cage_id=$1 and status<>'done'`, [req.cage.id]) : null;
    res.json({ cage: req.cage.num, ...l, ...(p || {}) });
  });
  app.post('/api/pole', poleAuth, async (req, res) => {
    const type = req.body?.type; if (!['in', 'out'].includes(type)) throw new Oops(400, 'type');
    res.json(await once(req.cage.wh, req.body.id && `pole:${req.cage.id}:${str(req.body.id)}`, (d) => F.pole(d, req.cage.wh, req.cage, { type, barcode: codeOf(req.body.barcode) || null }).then((result) => ({ result }))));
  });
  // the first puck (firmware v5): put this cage's pole key in its APP_KEY line
  // OLD_PUCK_CAGE=4 lets the puck that is already programmed (no key at all) work as the pole of cage 4. For bench tests only.
  const oldPuck = async (req, res, next) => {
    if (req.headers['x-app-key'] || !int(env.OLD_PUCK_CAGE)) return poleAuth(req, res, next);
    const c = await db.one(F.CAGE + ' where c.wh=(select min(id) from warehouses) and c.num=$1 and c.active', [int(env.OLD_PUCK_CAGE)]);
    if (!c) return res.status(404).json({ error: 'no_cage' });
    if (!c.pole_seen || Date.now() - new Date(c.pole_seen) > 4000) await db.run('update cages set pole_seen=now() where id=$1', [c.id]);
    req.cage = c; next();
  };
  app.get('/api/puck/cmd/:id', oldPuck, async (req, res) => { const l = await F.lamp(db, req.cage); res.json({ lit: l.mode !== 'off', color: parseInt(l.color.slice(1), 16) }); });
  app.get('/api/puck/placed/:id', oldPuck, async (req, res) => { await db.lock(req.cage.wh, (d) => F.pole(d, req.cage.wh, req.cage, { type: 'in' })); res.json({ ok: true }); });

  // Runs fn once per message id, so a repeated send (bad WiFi) never counts twice.
  const once = (wh, cid, fn) => db.lock(wh, async (d) => {
    if (cid) { const old = await d.one('select result from seen where wh=$1 and cid=$2', [wh, cid]); if (old) return old.result; }
    const result = await fn(d);
    if (cid) await d.run('insert into seen(wh,cid,result) values($1,$2,$3)', [wh, cid, JSON.stringify(result)]);
    return result;
  });
  setInterval(() => db.run(`delete from seen where ts < now() - interval '3 days'`).catch(() => {}), 36e5).unref();

  // ---- everyone below is signed in ----
  const role = (...r) => async (req, res, next) => {
    const u = await who(req);
    if (!u) return res.status(401).json({ error: 'signed_out' });
    if (u.role !== 'manager' && !r.includes(u.role)) return res.status(403).json({ error: 'not_allowed' });
    req.u = u; req.wh = u.wh; next();
  };
  const boss = role(), floor = role('worker'), all = role('worker', 'driver');

  // A key saved in the office wins. Otherwise the first warehouse uses the key already set on the server.
  const lwOf = async (wh) => {
    const w = await db.one('select lw_base,lw_key,id=(select min(id) from warehouses) as first from warehouses where id=$1', [wh]);
    if (w.lw_key) return { base: w.lw_base, key: O.unseal(w.lw_key, SECRET) };
    return w.first && env.LIONWHEEL_KEY ? { base: env.LIONWHEEL_BASE || 'https://members.lionwheel.com', key: env.LIONWHEEL_KEY } : null;
  };
  const askLW = async (wh, code) => {
    const c = await lwOf(wh);
    return c && O.lionwheel(c.base, c.key, code);
  };
  const lookup = async (wh, code) => {
    const p = await db.one('select town from parcels where wh=$1 and barcode=$2', [wh, code]);
    if (p?.town) return null;
    try { return await askLW(wh, code); } catch (e) { console.error('lionwheel', e.message); throw new Oops(502, 'lionwheel_down'); }
  };

  app.post('/api/scan', floor, async (req, res) => {
    const b = req.body, code = need(codeOf(b.code), 'no_code');
    const lw = await lookup(req.wh, code);
    res.json(await once(req.wh, b.cid && str(b.cid), (d) => F.scan(d, req.wh, req.u.id, { code, lw, pallet: int(b.pallet), again: !!b.again, offline: !!b.offline })));
  });
  const mine = async (req) => { const p = await db.one('select * from parcels where wh=$1 and id=$2', [req.wh, int(req.params.id)]); if (!p) throw new Oops(404, 'no_parcel'); return p; };
  app.get('/api/parcel/:id', all, async (req, res) => res.json(await F.parcelView(db, req.wh, (await mine(req)).id)));
  app.post('/api/parcel/:id/placed', floor, async (req, res) => {
    const p = await mine(req);
    await db.lock(req.wh, async (d) => { const q = await d.one('select * from parcels where id=$1', [p.id]); if (q.status === 'lit') await F.place(d, req.wh, q, 'manual', req.u.id); });
    res.json(await F.parcelView(db, req.wh, p.id));
  });
  app.post('/api/parcel/:id/cancel', floor, async (req, res) => {
    const p = await mine(req);
    await db.lock(req.wh, async (d) => {
      const q = await d.one('select * from parcels where id=$1', [p.id]);
      if (!['lit', 'in'].includes(q.status)) return;
      await d.run(`update parcels set status='pending', wrong_cage_id=null, received_at=null, scanned_at=null, pallet_id=null where id=$1`, [p.id]);
      await F.log(d, req.wh, 'cancelled', { barcode: p.barcode, parcel: p.id, cage: q.cage_id, user: req.u.id });
    });
    res.json({ ok: true });
  });
  // everything a phone needs to keep sorting when the WiFi drops
  app.get('/api/offline', floor, async (req, res) => res.json({
    cages: await db.all('select id,num,name from cages where wh=$1 and active', [req.wh]),
    towns: Object.fromEntries((await db.all('select norm,cage_id from towns where wh=$1', [req.wh])).map((t) => [t.norm, t.cage_id])),
    boxes: Object.fromEntries((await db.all(`select barcode,town from parcels where wh=$1 and status='pending' and town is not null order by id desc limit 5000`, [req.wh])).map((p) => [p.barcode, p.town]))
  }));

  // photo of a label or a handwritten number
  app.post('/api/label', calm(20), floor, async (req, res) => {
    if (!env.ANTHROPIC_API_KEY) throw new Oops(400, 'no_ai');
    let r; try { r = await O.readLabel(need(req.body.image), env.ANTHROPIC_API_KEY); } catch (e) { console.error('label', e.message); throw new Oops(502, 'ai_failed'); }
    const tries = [...new Set([r.scan_code, r.barcode, r.handwritten, r.order_id, ...(r.numbers || [])].map(codeOf).filter(Boolean))].slice(0, 6);
    let code = null;
    for (const t of tries) {
      const p = await db.one('select barcode from parcels where wh=$1 and (barcode=$2 or order_ref=$2)', [req.wh, t]);
      if (p) { code = p.barcode; break; }
      const lw = await askLW(req.wh, t).catch(() => null);
      if (lw?.found) { code = lw.code; break; }
    }
    // not known anywhere: the worker confirms what was read before it becomes a parcel
    res.json({ known: !!code, code: code || tries[0] || '', town: str(r.city) || str(r.region) });
  });
  app.post('/api/parcel', floor, async (req, res) => {
    const code = need(codeOf(req.body.code)), town = need(str(req.body.town));
    await db.run(`insert into parcels(wh,barcode,town) values($1,$2,$3) on conflict(wh,barcode) do update set town=excluded.town where parcels.status in ('pending','aside')`, [req.wh, code, town]);
    res.json({ ok: true });
  });

  // ---- pallets: how many should have come, how many did ----
  const pallet = (d, wh, id) => d.one(`select p.*, (select count(*)::int from parcels where pallet_id=p.id) counted from pallets p where wh=$1 and id=$2`, [wh, id]);
  app.get('/api/pallets', floor, async (req, res) => res.json(await db.all(`select p.id,p.name,p.expected,p.closed_at,(select count(*)::int from parcels where pallet_id=p.id) counted from pallets p where wh=$1 and (closed_at is null or ${dayOf('opened_at')}=${TODAY}) order by id desc`, [req.wh])));
  app.post('/api/pallets', floor, async (req, res) => {
    const n = int(req.body.expected); if (!n || n < 1 || n > 5000) throw new Oops(400, 'bad_number');
    const p = await db.one('insert into pallets(wh,name,expected,user_id) values($1,$2,$3,$4) returning id', [req.wh, str(req.body.name, 40) || 'משטח', n, req.u.id]);
    res.json(await pallet(db, req.wh, p.id));
  });
  app.post('/api/pallets/:id/close', floor, async (req, res) => {
    res.json(await db.lock(req.wh, async (d) => {
      const p = need(await pallet(d, req.wh, int(req.params.id)));
      const missing = p.expected - p.counted;
      if (!p.closed_at) {
        await d.run('update pallets set closed_at=now() where id=$1', [p.id]);
        await F.log(d, req.wh, missing > 0 ? 'shortage' : missing < 0 ? 'surplus' : 'pallet_ok', { user: req.u.id, note: `${p.name}: ${p.counted}/${p.expected}` });
      }
      // names, when the day's list says which boxes were on this pallet
      const list = missing > 0 ? await d.all(`select barcode,town from parcels where wh=$1 and pallet_ref=$2 and status='pending' order by barcode limit 100`, [req.wh, p.name]) : [];
      return { ...p, missing, list };
    }));
  });

  // ---- driver ----
  app.get('/api/cages', all, async (req, res) => res.json(await db.all(`select c.id,c.num,c.name,c.driver_id=$2 as mine,
    (select count(*)::int from parcels where cage_id=c.id and status in ('in','lit')) n from cages c where wh=$1 and active order by num`, [req.wh, req.u.id])));
  const cageOf = async (req) => {
    const c = await F.cageById(db, req.wh, int(req.params.id)); if (!c) throw new Oops(404, 'no_cage');
    if (req.u.role === 'driver' && c.driver_id && c.driver_id !== req.u.id) throw new Oops(403, 'not_your_cage');
    return c;
  };
  app.get('/api/cage/:id', all, async (req, res) => res.json(await F.pullState(db, req.wh, await cageOf(req))));
  app.post('/api/cage/:id/start', all, async (req, res) => { const c = await cageOf(req); res.json(await db.lock(req.wh, async (d) => { await F.startPull(d, req.wh, req.u.id, c); return F.pullState(d, req.wh, c); })); });
  app.post('/api/cage/:id/scan', all, async (req, res) => { const c = await cageOf(req); res.json(await once(req.wh, req.body.cid && str(req.body.cid), async (d) => { const r = await F.pullScan(d, req.wh, req.u.id, c, need(codeOf(req.body.code))); return { ...r, state: await F.pullState(d, req.wh, c) }; })); });
  app.post('/api/cage/:id/finish', all, async (req, res) => {
    const c = await cageOf(req), stay = req.u.role === 'manager' && Array.isArray(req.body.stay) ? req.body.stay.map(int) : [];
    res.json(await db.lock(req.wh, async (d) => { const result = await F.finishPull(d, req.wh, req.u.id, c, { force: !!req.body.force, stay }); return { result, state: await F.pullState(d, req.wh, c) }; }));
  });

  // ---- office ----
  app.get('/api/live', boss, async (req, res) => {
    const w = [req.wh];
    const sum = await db.one(`select count(*) filter (where ${dayOf('received_at')}=${TODAY})::int received, count(*) filter (where status in ('in','lit'))::int inside,
      count(*) filter (where ${dayOf('out_at')}=${TODAY})::int out, count(*) filter (where status='aside')::int aside, count(*) filter (where status='pending')::int pending from parcels where wh=$1`, w);
    sum.hour = (await db.one(`select count(*)::int n from parcels where wh=$1 and received_at > now()-interval '1 hour'`, w)).n;
    sum.caught = (await db.one(`select count(*)::int n from events where wh=$1 and type in ('wrong_cage','wrong_truck') and ${dayOf('ts')}=${TODAY}`, w)).n;
    const cages = await db.all(`${F.CAGE.replace('select c.*', `select c.id,c.num,c.name,c.pole_key is not null as has_pole,c.pole_seen is not null as pole_ever,
      (select count(*)::int from parcels where cage_id=c.id and status in ('in','lit')) n,
      (select count(*)::int from parcels where cage_id=c.id and status='lit') lit,
      (select count(*)::int from parcels where wrong_cage_id=c.id) red,
      (select count(*)::int from parcels where cage_id=c.id and status='in' and ${dayOf('received_at')}<${TODAY}) old,
      (select row_to_json(x) from (select counted,expected,status from pulls where cage_id=c.id and status<>'done') x) pull,
      (select name from users where id=c.driver_id) driver`)} where c.wh=$1 and c.active order by num`, w);
    const alerts = [];
    for (const g of await db.all(`select p.*, c.num, c.name cage, u.name who from pulls p join cages c on c.id=p.cage_id left join users u on u.id=p.user_id where p.wh=$1 and p.status='gap'`, w)) alerts.push({ kind: 'gap', ...g });
    for (const r of await db.all(`select p.id,p.barcode,w.num wnum,w.name wname,c.num,c.name cage,u.name who from parcels p join cages w on w.id=p.wrong_cage_id join cages c on c.id=p.cage_id left join users u on u.id=p.user_id where p.wh=$1`, w)) alerts.push({ kind: 'wrong', ...r });
    for (const t of await db.all(`select min(town) town, count(*)::int n, min(barcode) barcode from parcels where wh=$1 and status='aside' and reason='no_cage' group by upper(town)`, w)) alerts.push({ kind: 'town', ...t });
    for (const p of await db.all(`select p.id,p.barcode,p.scanned_at ts,u.name who from parcels p left join users u on u.id=p.user_id where p.wh=$1 and status='aside' and reason='not_found' order by scanned_at desc limit 20`, w)) alerts.push({ kind: 'unknown', ...p });
    for (const p of await db.all(`select p.id,p.barcode,c.num,c.name cage,u.name who from parcels p join cages c on c.id=p.cage_id left join users u on u.id=p.user_id where p.wh=$1 and status='lit' and wrong_cage_id is null and scanned_at < now()-interval '3 minutes' limit 20`, w)) alerts.push({ kind: 'stuck', ...p });
    for (const e of await db.all(`select e.id,e.type,e.note,e.barcode,e.ts,c.num,c.name cage from events e left join cages c on c.id=e.cage_id where e.wh=$1 and not acked and type in ('shortage','unknown_in','unexpected_out') and ts > now()-interval '2 days' order by e.id desc limit 20`, w)) alerts.push({ kind: 'event', ...e });
    for (const c of cages) { if (c.pole_ever && !c.pole_on) alerts.push({ kind: 'pole', num: c.num, cage: c.name }); if (c.old) alerts.push({ kind: 'old', num: c.num, cage: c.name, n: c.old }); }
    const feed = await db.all(`select e.id,e.ts,e.type,e.barcode,e.note,c.num,c.name cage,u.name who from events e left join cages c on c.id=e.cage_id left join users u on u.id=e.user_id where e.wh=$1 order by e.id desc limit 25`, w);
    res.json({ sum, cages, alerts, feed });
  });
  app.post('/api/events/:id/ack', boss, async (req, res) => { await db.run('update events set acked=true where wh=$1 and id=$2', [req.wh, int(req.params.id)]); res.json({ ok: true }); });

  app.get('/api/parcels', boss, async (req, res) => {
    const q = '%' + str(req.query.q).replace(/[%_\\]/g, '\\$&') + '%', st = str(req.query.status), cage = int(req.query.cage) || null, day = /^\d{4}-\d\d-\d\d$/.test(req.query.day) ? req.query.day : null;
    const max = req.query.all ? 20000 : 200;
    res.json(await db.all(`select p.id,p.barcode,p.town,p.recipient,p.address,p.order_ref,p.kg::float kg,p.status,p.reason,p.scanned_at,p.received_at,p.out_at,c.num,c.name cage,w.num wrong,u.name who
      from parcels p left join cages c on c.id=p.cage_id left join cages w on w.id=p.wrong_cage_id left join users u on u.id=p.user_id
      where p.wh=$1 and (p.barcode ilike $2 or coalesce(p.town,'') ilike $2 or coalesce(p.order_ref,'') ilike $2 or coalesce(p.recipient,'') ilike $2)
      and ($3='' or ($3='bad' and (p.status='aside' or p.wrong_cage_id is not null)) or p.status=$3 or ($3='in' and p.status='lit')) and ($4::int is null or p.cage_id=$4)
      and ($5::date is null or ${dayOf('p.received_at')}=$5) order by coalesce(p.scanned_at,p.created_at) desc limit ${max}`, [req.wh, q, st, cage, day]));
  });
  app.get('/api/parcels/:id/log', boss, async (req, res) => res.json(await db.all(`select e.ts,e.type,e.note,e.src,c.num,c.name cage,u.name who from events e left join cages c on c.id=e.cage_id left join users u on u.id=e.user_id where e.wh=$1 and e.parcel_id=$2 order by e.id`, [req.wh, int(req.params.id)])));
  // set a town by hand, or look the box up again
  app.post('/api/parcels/:id/town', boss, async (req, res) => {
    const p = await mine(req); let town = str(req.body.town);
    if (!town) { let lw; try { lw = await askLW(req.wh, p.barcode); } catch { throw new Oops(502, 'lionwheel_down'); } if (!lw?.found || !lw.town) throw new Oops(404, 'still_unknown'); town = lw.town; }
    await db.run(`update parcels set town=$2, status=case when status='aside' then 'pending' else status end, reason=null where id=$1`, [p.id, town]);
    await F.log(db, req.wh, 'town_set', { barcode: p.barcode, parcel: p.id, user: req.u.id, note: town });
    res.json({ ok: true });
  });

  app.get('/api/map', boss, async (req, res) => {
    const towns = await db.all('select label,cage_id from towns where wh=$1 order by label', [req.wh]);
    const cages = await db.all(F.CAGE.replace('select c.*', 'select c.id,c.num,c.name,c.driver_id,c.pole_key is not null as has_pole,c.pole_seen') + ' where c.wh=$1 and c.active order by num', [req.wh]);
    res.json({ cages: cages.map((c) => ({ ...c, towns: towns.filter((t) => t.cage_id === c.id).map((t) => t.label) })), drivers: await db.all(`select id,name from users where wh=$1 and active and role='driver' order by name`, [req.wh]) });
  });
  const setTown = async (d, wh, town, cage) => {
    await d.run('insert into towns(wh,norm,label,cage_id) values($1,$2,$3,$4) on conflict(wh,norm) do update set cage_id=excluded.cage_id, label=excluded.label, demo=false', [wh, need(F.normTown(town)), town, cage]);
  };
  // boxes that waited aside for this town can be scanned again
  const free = async (d, wh) => { for (const p of await d.all(`select id,town from parcels where wh=$1 and status='aside' and reason='no_cage'`, [wh])) if (await d.one('select 1 from towns where wh=$1 and norm=$2', [wh, F.normTown(p.town)])) await d.run(`update parcels set status='pending', reason=null where id=$1`, [p.id]); };
  app.post('/api/towns', boss, async (req, res) => {
    const c = await cageOf({ ...req, u: req.u, wh: req.wh, params: { id: req.body.cage } });
    await db.lock(req.wh, async (d) => { await setTown(d, req.wh, need(str(req.body.town)), c.id); await free(d, req.wh); });
    res.json({ ok: true });
  });
  app.post('/api/cages', boss, async (req, res) => {
    const b = req.body, id = int(b.id), num = int(b.num), name = need(str(b.name, 40)), towns = (b.towns || []).map((t) => str(t)).filter(Boolean);
    if (!num || num < 1 || num > 999) throw new Oops(400, 'bad_number');
    res.json(await db.lock(req.wh, async (d) => {
      const clash = await d.one('select id from cages where wh=$1 and num=$2 and active', [req.wh, num]);
      if (clash && clash.id !== id) throw new Oops(409, 'num_taken');
      const drv = b.driver_id ? await d.one(`select id from users where wh=$1 and id=$2 and role='driver' and active`, [req.wh, int(b.driver_id)]) : null;
      const c = id ? await d.one('update cages set num=$3,name=$4,driver_id=$5,demo=false where wh=$1 and id=$2 and active returning id', [req.wh, id, num, name, drv?.id ?? null])
        : await d.one('insert into cages(wh,num,name,driver_id) values($1,$2,$3,$4) returning id', [req.wh, num, name, drv?.id ?? null]);
      need(c, 'no_cage');
      await d.run('delete from towns where wh=$1 and cage_id=$2', [req.wh, c.id]);
      const moved = [];
      for (const t of towns) { const o = await d.one('select c.num,c.name from towns t join cages c on c.id=t.cage_id where t.wh=$1 and norm=$2', [req.wh, F.normTown(t)]); if (o) moved.push(`${t} (היה בכלוב ${o.num})`); await setTown(d, req.wh, t, c.id); }
      await free(d, req.wh);
      return { id: c.id, moved };
    }));
  });
  app.post('/api/cages/:id/delete', boss, async (req, res) => {
    const c = await cageOf(req);
    await db.lock(req.wh, async (d) => {
      if (await d.one(`select 1 from parcels where cage_id=$1 and status in ('in','lit') limit 1`, [c.id])) throw new Oops(409, 'cage_not_empty');
      await d.run('delete from towns where cage_id=$1', [c.id]); await d.run('update cages set active=false, pole_key=null where id=$1', [c.id]);
    });
    res.json({ ok: true });
  });
  app.post('/api/cages/:id/pole', boss, async (req, res) => {
    const c = await cageOf(req), key = req.body.remove ? null : 'pole_' + crypto.randomBytes(18).toString('base64url');
    await db.run('update cages set pole_key=$2, pole_seen=null where id=$1', [c.id, key]); res.json({ key });
  });
  // the cage list from Excel: replaces which town goes where
  app.post('/api/map/import', boss, async (req, res) => {
    const rows = (Array.isArray(req.body.rows) ? req.body.rows : []).slice(0, 5000), seen = new Map(), clash = [], groups = new Map();
    rows.forEach((r) => {
      const town = str(r.town), cage = str(r.cage, 40), k = F.normTown(town); if (!k || !cage) return;
      if (seen.has(k) && seen.get(k) !== cage) clash.push(`${town}: ${seen.get(k)} / ${cage}`);
      if (seen.has(k)) return; seen.set(k, cage);
      if (!groups.has(cage)) groups.set(cage, { num: int(r.num) || (/^\d+$/.test(cage) ? Number(cage) : null), towns: [] });
      groups.get(cage).towns.push(town);
    });
    if (clash.length) return res.status(409).json({ error: 'town_twice', list: clash });
    if (!groups.size) throw new Oops(400, 'empty_file');
    res.json(await db.lock(req.wh, async (d) => {
      const now = await d.all('select id,num,name from cages where wh=$1 and active', [req.wh]);
      const used = new Set([...now.map((c) => c.num), ...[...groups.values()].map((g) => g.num).filter(Boolean)]); let next = 1;
      await d.run('delete from towns where wh=$1', [req.wh]);
      for (const [name, g] of groups) {
        let c = now.find((x) => (g.num ? x.num === g.num : x.name === name));
        if (c) await d.run('update cages set name=$2,demo=false where id=$1', [c.id, name]);
        else { let n = g.num; if (!n) { while (used.has(next)) next++; n = next; used.add(n); } c = await d.one('insert into cages(wh,num,name) values($1,$2,$3) returning id', [req.wh, n, name]); }
        for (const t of g.towns) await setTown(d, req.wh, t, c.id);
      }
      await free(d, req.wh);
      return { towns: seen.size, cages: groups.size };
    }));
  });
  // the day's list
  app.post('/api/manifest', boss, async (req, res) => {
    const rows = (Array.isArray(req.body.rows) ? req.body.rows : []).slice(0, 20000);
    res.json(await db.lock(req.wh, async (d) => {
      let n = 0; const lost = new Set(), known = new Set((await d.all('select norm from towns where wh=$1', [req.wh])).map((t) => t.norm));
      for (const r of rows) {
        const code = codeOf(r.barcode), town = str(r.town); if (!code || !town) continue;
        await d.run(`insert into parcels(wh,barcode,town,order_ref,kg,pallet_ref,recipient,address) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(wh,barcode) do update
          set town=excluded.town, order_ref=excluded.order_ref, kg=excluded.kg, pallet_ref=excluded.pallet_ref, recipient=excluded.recipient, address=excluded.address, demo=false where parcels.status in ('pending','aside')`,
          [req.wh, code, town, str(r.order) || null, Number.isFinite(+r.kg) && +r.kg > 0 ? +r.kg : null, str(r.pallet, 40) || null, str(r.recipient) || null, str(r.address, 120) || null]);
        n++; if (!known.has(F.normTown(town))) lost.add(town);
      }
      if (!n) throw new Oops(400, 'empty_file');
      await F.log(d, req.wh, 'manifest', { user: req.u.id, note: String(n) });
      return { n, lost: [...lost] };
    }));
  });
  app.post('/api/demo/clear', boss, async (req, res) => {
    await db.lock(req.wh, (d) => D.clear(d, req.wh));
    res.json({ ok: true });
  });
  app.post('/api/demo/load', boss, async (req, res) => res.json(await db.lock(req.wh, (d) => D.load(d, req.wh, req.u.id))));

  app.get('/api/report', boss, async (req, res) => {
    const day = /^\d{4}-\d\d-\d\d$/.test(req.query.day) ? req.query.day : (await db.one(`select ${TODAY}::text d`)).d, a = [req.wh, day];
    const E = `wh=$1 and ${dayOf('ts')}=$2`;
    const cages = await db.all(`select c.num,c.name,
      count(p.id)::int received, count(p.id) filter (where p.status='out')::int out, count(p.id) filter (where p.status in ('in','lit'))::int stayed,
      (select count(*)::int from events where ${E} and cage_id=c.id and type in ('wrong_cage','wrong_truck')) caught
      from cages c left join parcels p on p.cage_id=c.id and ${dayOf('p.received_at')}=$2 where c.wh=$1 and (c.active or p.id is not null) group by c.id order by c.num`, a);
    const hours = await db.all(`select extract(hour from received_at at time zone '${TZ}')::int h, count(*)::int n from parcels where wh=$1 and ${dayOf('received_at')}=$2 group by 1 order by 1`, a);
    const crew = await db.all(`select u.name, count(*)::int n from parcels p join users u on u.id=p.user_id where p.wh=$1 and ${dayOf('p.received_at')}=$2 group by u.id order by n desc`, a);
    const extra = await db.one(`select (select count(*)::int from parcels where wh=$1 and status='aside' and ${dayOf('received_at')}=$2) aside,
      (select count(*)::int from events where ${E} and type='gap_closed') manual`, a);
    extra.shortages = (await db.all(`select note from events where ${E} and type='shortage' order by id`, a)).map((e) => e.note);
    extra.stayed = await db.all(`select p.id,p.barcode,p.town,p.received_at,c.num,c.name cage from parcels p join cages c on c.id=p.cage_id where p.wh=$1 and ${dayOf('p.received_at')}=$2 and p.status in ('in','lit') order by p.received_at limit 50`, a);
    res.json({ day, cages, hours, crew, ...extra });
  });

  app.get('/api/team', boss, async (req, res) => {
    const w = await db.one('select name,join_code from warehouses where id=$1', [req.wh]), c = await lwOf(req.wh);
    res.json({ ...w, lw: !!c, lw_base: c?.base, ai: !!env.ANTHROPIC_API_KEY, me: req.u.id, users: await db.all(`select u.id,u.name,u.role,u.last_at,(select count(*)::int from parcels where user_id=u.id and ${dayOf('scanned_at')}=${TODAY}) n from users u where wh=$1 and active order by role desc,name`, [req.wh]) });
  });
  app.post('/api/users', boss, async (req, res) => {
    const b = req.body, id = int(b.id), name = need(str(b.name, 40)), r = b.role;
    if (!['worker', 'driver', 'manager'].includes(r)) throw new Oops(400, 'role');
    const old = id ? need(await db.one('select * from users where wh=$1 and id=$2 and active', [req.wh, id])) : null;
    if (old?.id === req.u.id && r !== 'manager') throw new Oops(400, 'own_role');
    if ((!old || b.pass || old.role !== r) && !passOk(r, b.pass)) throw new Oops(400, r === 'manager' ? 'weak_pass' : 'bad_pin');
    if (await db.one('select 1 from users where wh=$1 and name=$2 and active and id<>$3', [req.wh, name, id || 0])) throw new Oops(409, 'name_taken');
    if (!old) await db.run('insert into users(wh,name,role,pass) values($1,$2,$3,$4)', [req.wh, name, r, await hash(String(b.pass))]);
    else {
      await db.run('update users set name=$2, role=$3 where id=$1', [id, name, r]);
      if (b.pass) await db.run('update users set pass=$2, ver=ver+1, fails=0, locked_until=null where id=$1', [id, await hash(String(b.pass))]);
      if (id === req.u.id) enter(res, await db.one('select * from users where id=$1', [id]));
    }
    res.json({ ok: true });
  });
  app.post('/api/users/:id/delete', boss, async (req, res) => {
    const id = int(req.params.id); if (id === req.u.id) throw new Oops(400, 'own_role');
    await db.run('update users set active=false, ver=ver+1 where wh=$1 and id=$2', [req.wh, id]); await db.run('update cages set driver_id=null where wh=$1 and driver_id=$2', [req.wh, id]); res.json({ ok: true });
  });
  app.post('/api/team/code', boss, async (req, res) => { const c = joinCode(); await db.run('update warehouses set join_code=$2 where id=$1', [req.wh, c]); res.json({ code: c }); });
  const LW_HOSTS = (env.LW_HOSTS || 'members.lionwheel.com,test.lionwheel.com').split(',');
  app.post('/api/team/lionwheel', boss, async (req, res) => {
    let u; try { u = new URL(str(req.body.base, 200)); } catch { throw new Oops(400, 'bad_address'); }
    if (!LW_HOSTS.includes(u.host)) throw new Oops(400, 'bad_address');
    const key = str(req.body.key, 300);
    if (key) await db.run('update warehouses set lw_base=$2, lw_key=$3 where id=$1', [req.wh, u.href, O.seal(key, SECRET)]);
    else { // the saved key may only go to the address it was saved with
      const c = await lwOf(req.wh);
      if (!c || new URL(c.base).href !== u.href) throw new Oops(400, 'need_key');
    }
    try { await askLW(req.wh, 'SORTCART-CHECK'); res.json({ ok: true }); } catch (e) { console.error('lionwheel', e.message); throw new Oops(502, 'lionwheel_down'); }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
  app.use((e, req, res, next) => { const s = e.status || 500; if (s === 500) console.error(req.method, req.path, e); res.status(s).json({ error: s === 500 ? 'server' : e.message }); });
  return { app, db };
}
if (require.main === module) build().then(({ app }) => { const p = process.env.PORT || 3000; app.listen(p, () => console.log('SortCart on ' + p)); }).catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { build };
