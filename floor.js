// The rules of the sorting floor: what happens when a box is scanned, placed or taken out.
const { normTown } = require('./towns.js');
const POLE_ALIVE = 15; // seconds since the pole last spoke to us
const log = (d, wh, type, x = {}) => d.run(
  'insert into events(wh,type,barcode,parcel_id,cage_id,user_id,src,note) values($1,$2,$3,$4,$5,$6,$7,$8)',
  [wh, type, x.barcode ?? null, x.parcel ?? null, x.cage ?? null, x.user ?? null, x.src ?? null, x.note ?? null]);
const CAGE = `select c.*, (c.pole_seen > now() - interval '${POLE_ALIVE} seconds') is true as pole_on from cages c`;
const cageById = (d, wh, id) => d.one(CAGE + ' where c.wh=$1 and c.id=$2 and c.active', [wh, id]);
const cageOfTown = (d, wh, town) => d.one(CAGE + ' join towns t on t.cage_id=c.id where t.wh=$1 and t.norm=$2 and c.active', [wh, normTown(town)]);
const brief = (c) => c && { id: c.id, num: c.num, name: c.name, pole: !!c.pole_on };
const view = (p, c, w) => ({ id: p.id, barcode: p.barcode, town: p.town, status: p.status, reason: p.reason, cage: brief(c), wrong: brief(w) });

async function parcelView(d, wh, id) {
  const p = await d.one('select * from parcels where wh=$1 and id=$2', [wh, id]);
  if (!p) return null;
  return view(p, p.cage_id && await cageById(d, wh, p.cage_id), p.wrong_cage_id && await cageById(d, wh, p.wrong_cage_id));
}

// lw: what LionWheel said about a box we don't know yet ({found,...}) or null
async function scan(d, wh, user, { code, lw, pallet, again, offline }) {
  let p = await d.one('select * from parcels where wh=$1 and barcode=$2', [wh, code]);
  if (!p && lw?.found) p = await d.one('select * from parcels where wh=$1 and lw_id=$2', [wh, lw.id]);
  if (p && p.status === 'in') return { result: 'already', parcel: await parcelView(d, wh, p.id) };
  if (p && p.status === 'out' && !again) return { result: 'was_out', parcel: await parcelView(d, wh, p.id) };
  if (!p) p = await d.one('insert into parcels(wh,barcode,town,order_ref,lw_id) values($1,$2,$3,$4,$5) returning *',
    [wh, lw?.found ? lw.code : code, lw?.town || null, lw?.order || null, lw?.id || null]);
  else if (!p.town && lw?.town) p = await d.one('update parcels set town=$2, lw_id=$3, order_ref=coalesce(order_ref,$4) where id=$1 returning *', [p.id, lw.town, lw.id, lw.order]);
  const pal = pallet ? await d.one('select id from pallets where wh=$1 and id=$2 and closed_at is null', [wh, pallet]) : null;
  const cage = p.town ? await cageOfTown(d, wh, p.town) : null;
  if (!cage) {
    const reason = p.town ? 'no_cage' : 'not_found';
    await d.run(`update parcels set status='aside', reason=$2, user_id=$3, scanned_at=now(), received_at=coalesce(received_at,now()), pallet_id=coalesce($4,pallet_id), cage_id=null, wrong_cage_id=null where id=$1`, [p.id, reason, user, pal?.id ?? null]);
    await log(d, wh, reason, { barcode: p.barcode, parcel: p.id, user, note: p.town });
    return { result: 'aside', parcel: await parcelView(d, wh, p.id) };
  }
  const wait = cage.pole_on && !offline;
  const back = p.status === 'out';
  await d.run(`update parcels set status=$2, reason=null, cage_id=$3, wrong_cage_id=null, user_id=$4, scanned_at=now(), out_at=null, pull_id=null,
    received_at=${back ? 'now()' : 'coalesce(received_at,now())'}, pallet_id=coalesce($5,pallet_id) where id=$1`, [p.id, wait ? 'lit' : 'in', cage.id, user, pal?.id ?? null]);
  await log(d, wh, back ? 'scanned_again' : 'scanned', { barcode: p.barcode, parcel: p.id, cage: cage.id, user, src: offline ? 'offline' : 'scan' });
  if (!wait) await log(d, wh, 'placed', { barcode: p.barcode, parcel: p.id, cage: cage.id, user, src: 'scan' });
  return { result: 'ok', parcel: await parcelView(d, wh, p.id) };
}

async function place(d, wh, p, src, user) {
  await d.run(`update parcels set status='in', wrong_cage_id=null where id=$1`, [p.id]);
  await log(d, wh, 'placed', { barcode: p.barcode, parcel: p.id, cage: p.cage_id, user: user ?? p.user_id, src });
}

// A pole noticed a box going in or out of its cage.
async function pole(d, wh, cage, { type, barcode }) {
  const pull = await d.one(`select * from pulls where cage_id=$1 and status<>'done'`, [cage.id]);
  const known = barcode ? await d.one('select * from parcels where wh=$1 and barcode=$2', [wh, barcode]) : null;
  if (type === 'in') {
    if (pull) { await d.run('update pulls set counted=greatest(counted-1,0) where id=$1', [pull.id]); if (known?.pull_id === pull.id) await d.run(`update parcels set status='in', out_at=null, pull_id=null where id=$1`, [known.id]); return 'returned'; }
    const mine = known ? (known.status === 'lit' && known.cage_id === cage.id ? known : null)
      : await d.one(`select * from parcels where wh=$1 and cage_id=$2 and status='lit' order by scanned_at limit 1`, [wh, cage.id]);
    if (mine) { await place(d, wh, mine, 'pole'); return 'placed'; }
    const lost = known ? (known.status === 'lit' ? known : null)
      : await d.one(`select * from parcels where wh=$1 and status='lit' and wrong_cage_id is null order by scanned_at desc limit 1`, [wh]);
    if (lost) {
      await d.run('update parcels set wrong_cage_id=$2 where id=$1', [lost.id, cage.id]);
      await log(d, wh, 'wrong_cage', { barcode: lost.barcode, parcel: lost.id, cage: lost.cage_id, user: lost.user_id, src: 'pole', note: `${cage.num}. ${cage.name}` });
      return 'wrong';
    }
    await log(d, wh, 'unknown_in', { barcode, cage: cage.id, src: 'pole' });
    return 'unknown';
  }
  if (pull) {
    if (known && (known.cage_id !== cage.id || known.status === 'out')) return 'ignored';
    if (known) { await d.run(`update parcels set status='out', out_at=now(), pull_id=$2 where id=$1`, [known.id, pull.id]); await log(d, wh, 'out', { barcode, parcel: known.id, cage: cage.id, user: pull.user_id, src: 'pole' }); }
    await d.run('update pulls set counted=least(counted+1, expected) where id=$1', [pull.id]);
    return 'counted';
  }
  const red = await d.one('select * from parcels where wh=$1 and wrong_cage_id=$2 order by scanned_at limit 1', [wh, cage.id]);
  if (red) { await d.run('update parcels set wrong_cage_id=null where id=$1', [red.id]); return 'cleared'; }
  await log(d, wh, 'unexpected_out', { barcode, cage: cage.id, src: 'pole' });
  return 'unexpected';
}
// What the lamp should show right now.
async function lamp(d, cage) {
  if (await d.one('select 1 from parcels where wrong_cage_id=$1 limit 1', [cage.id])) return { mode: 'red', color: '#C41C0C' };
  if (await d.one(`select 1 from pulls where cage_id=$1 and status<>'done'`, [cage.id])) return { mode: 'pull', color: '#1238E0' };
  if (await d.one(`select 1 from parcels where cage_id=$1 and status='lit' limit 1`, [cage.id])) return { mode: 'lit', color: '#1238E0' };
  return { mode: 'off', color: '#000000' };
}

// ---- driver takes a cage out ----
async function pullState(d, wh, cage) {
  const pull = await d.one(`select * from pulls where cage_id=$1 and status<>'done'`, [cage.id]);
  const parcels = await d.all(`select id,barcode,town,recipient,address,status from parcels where wh=$1 and cage_id=$2 and (status in ('in','lit') or ($3::int is not null and pull_id=$3)) order by received_at`, [wh, cage.id, pull?.id ?? null]);
  return { cage: brief(cage), parcels, pull: pull && { id: pull.id, expected: pull.expected, counted: pull.counted, status: pull.status } };
}
async function startPull(d, wh, user, cage) {
  const open = await d.one(`select * from pulls where cage_id=$1 and status<>'done'`, [cage.id]);
  if (open) { await d.run(`update pulls set status='open' where id=$1`, [open.id]); return; }
  const n = (await d.one(`select count(*)::int n from parcels where wh=$1 and cage_id=$2 and status='in'`, [wh, cage.id])).n;
  if (!n) return;
  await d.run('insert into pulls(wh,cage_id,user_id,expected) values($1,$2,$3,$4)', [wh, cage.id, user, n]);
  await log(d, wh, 'pull_start', { cage: cage.id, user, note: String(n) });
}
async function pullScan(d, wh, user, cage, code) {
  const pull = await d.one(`select * from pulls where cage_id=$1 and status<>'done'`, [cage.id]);
  if (!pull) return { result: 'no_pull' };
  const p = await d.one('select * from parcels where wh=$1 and barcode=$2', [wh, code]);
  if (!p) return { result: 'unknown' };
  if (p.cage_id !== cage.id) {
    await log(d, wh, 'wrong_truck', { barcode: code, parcel: p.id, cage: p.cage_id, user, note: `${cage.num}. ${cage.name}` });
    return { result: 'wrong', parcel: await parcelView(d, wh, p.id) };
  }
  if (p.status === 'out') return { result: 'already' };
  await d.run(`update parcels set status='out', out_at=now(), pull_id=$2, wrong_cage_id=null where id=$1`, [p.id, pull.id]);
  // with a live pole the pole does the counting, so a scan never counts twice
  if (!cage.pole_on) await d.run('update pulls set counted=least(counted+1, expected) where id=$1', [pull.id]);
  await log(d, wh, 'out', { barcode: code, parcel: p.id, cage: cage.id, user, src: 'scan' });
  return { result: 'ok' };
}
// force: the driver says the cage is empty. stay: ids a manager says are still in the cage.
async function finishPull(d, wh, user, cage, { force, stay = [] }) {
  const pull = await d.one(`select * from pulls where cage_id=$1 and status<>'done'`, [cage.id]);
  if (!pull) return 'done';
  const gap = pull.expected - pull.counted;
  if (gap > 0 && !force && !stay.length) {
    if (pull.status !== 'gap') await log(d, wh, 'gap', { cage: cage.id, user, note: `${pull.counted}/${pull.expected}` });
    await d.run(`update pulls set status='gap' where id=$1`, [pull.id]);
    return 'gap';
  }
  const left = await d.all(`select * from parcels where wh=$1 and cage_id=$2 and status='in' and received_at <= $3`, [wh, cage.id, pull.started_at]);
  for (const p of left) if (!stay.includes(p.id)) {
    await d.run(`update parcels set status='out', out_at=now(), pull_id=$2 where id=$1`, [p.id, pull.id]);
    await log(d, wh, 'out', { barcode: p.barcode, parcel: p.id, cage: cage.id, user, src: gap > 0 ? 'manual' : 'count' });
  }
  if (gap > 0) await log(d, wh, 'gap_closed', { cage: cage.id, user, src: 'manual', note: String(gap) });
  await d.run(`update pulls set status='done', ended_at=now(), manual=$2 where id=$1`, [pull.id, Math.max(gap, 0)]);
  return 'done';
}
module.exports = { log, scan, place, pole, lamp, pullState, startPull, pullScan, finishPull, parcelView, cageById, CAGE, normTown };
