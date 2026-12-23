// A made-up warehouse for showing the system. Names and addresses are invented. Everything here can be deleted with one click.
const { normTown } = require('./towns.js');
const LINES = [['תל אביב', ['תל אביב', 'רמת גן', 'גבעתיים']], ['מרכז', ['ראשון לציון', 'רחובות', 'פתח תקווה']], ['שרון', ['הרצליה', 'נתניה', 'כפר סבא']], ['דרום', ['אשדוד', 'אשקלון', 'באר שבע']], ['ירושלים', ['ירושלים', 'בית שמש']], ['צפון', ['חיפה', 'עכו', 'כרמיאל']]];
const FIRST = ['נועה', 'איתי', 'מיכל', 'עומר', 'שירה', 'יונתן', 'תמר', 'אמיר', 'ליאור', 'רונן', 'הילה', 'גיא', 'סמי', 'אורית', 'ניר', 'מאיה'];
const LAST = ['לוי', 'כהן', 'מזרחי', 'פרץ', 'ביטון', 'אברהם', 'דהן', 'חדד', 'שפירא', 'גולן', 'נסים'];
const STREET = ['הרצל', 'ויצמן', 'ז׳בוטינסקי', 'הזית', 'הגפן', 'בן גוריון', 'הרימון', 'רוטשילד', 'האורן', 'סוקולוב', 'אלון', 'הנרקיס', 'ביאליק'];
const TOWNS = LINES.flatMap((l) => l[1]);
const COUNT = 48;
// 1-12 not here yet (for scanning live), 13-14 aside, 15 in the wrong cage, 16-25 already left, the rest are in their cages
const stage = (n) => (n <= 12 ? 'pending' : n === 13 ? 'no_cage' : n === 14 ? 'not_found' : n === 15 ? 'wrong' : n <= 25 ? 'out' : 'in');

async function clear(d, wh) {
  await d.run('delete from events where wh=$1 and (parcel_id in (select id from parcels where wh=$1 and demo) or cage_id in (select id from cages where wh=$1 and demo))', [wh]);
  await d.run('delete from parcels where wh=$1 and demo', [wh]);
  await d.run('delete from pulls p where wh=$1 and not exists (select 1 from parcels where pull_id=p.id)', [wh]);
  await d.run('delete from towns where wh=$1 and demo', [wh]);
  // a demo cage that now holds real boxes or real towns stays
  await d.run(`update cages c set active=false, pole_key=null where wh=$1 and demo and not exists (select 1 from towns where cage_id=c.id) and not exists (select 1 from parcels where cage_id=c.id and status in ('in','lit'))`, [wh]);
}
async function load(d, wh, me) {
  await clear(d, wh);
  const cages = await d.all('select id,num,name from cages where wh=$1 and active', [wh]);
  for (const [name, towns] of LINES) {
    const free = []; for (const t of towns) if (!(await d.one('select 1 from towns where wh=$1 and norm=$2', [wh, normTown(t)]))) free.push(t);
    if (!free.length) continue;
    let c = cages.find((x) => x.name === name);
    if (!c) {
      let num = 1; while (cages.some((x) => x.num === num)) num++;
      c = await d.one('insert into cages(wh,num,name,demo) values($1,$2,$3,true) returning id,num,name', [wh, num, name]); cages.push(c);
    }
    for (const t of free) await d.run('insert into towns(wh,norm,label,cage_id,demo) values($1,$2,$3,$4,true)', [wh, normTown(t), t, c.id]);
  }
  const crew = (await d.all(`select id from users where wh=$1 and active and role='worker' order by id`, [wh])).map((u) => u.id); if (!crew.length) crew.push(me);
  // spread over the last 5 hours, but never before midnight
  const span = Math.max(20, Math.min(300, (await d.one(`select floor(extract(epoch from (now() at time zone 'Asia/Jerusalem')::time)/60)::int m`)).m - 1));
  const ev = (type, p, cage, user, min, src, note) => d.run(`insert into events(wh,ts,type,barcode,parcel_id,cage_id,user_id,src,note) values($1, now()-make_interval(mins=>$2::int),$3,$4,$5,$6,$7,$8,$9)`, [wh, min, type, p.barcode, p.id, cage, user, src, note]);
  for (let n = 1; n <= COUNT; n++) {
    const st = stage(n), town = st === 'no_cage' ? 'אילת' : st === 'not_found' ? null : TOWNS[(n * n * 3 + n) % TOWNS.length], user = crew[n % crew.length];
    const cage = town && st !== 'no_cage' ? (await d.one('select cage_id from towns where wh=$1 and norm=$2', [wh, normTown(town)])).cage_id : null;
    const who = town && `${FIRST[(n * 5) % FIRST.length]} ${LAST[(n * 3) % LAST.length]}`, addr = town && `${STREET[(n * 4) % STREET.length]} ${(n * 13) % 90 + 1}`;
    const min = Math.round(span * (COUNT + 1 - (n === 13 || n === 14 || n === 15 ? 46 : n)) / (COUNT + 1)), out = Math.max(1, Math.round(min / 3));
    const status = { no_cage: 'aside', not_found: 'aside', wrong: 'lit' }[st] || st, here = st !== 'pending';
    const other = st === 'wrong' ? cages.find((c) => c.id !== cage) : null;
    const p = await d.one(`insert into parcels(wh,barcode,town,recipient,address,order_ref,kg,demo,cage_id,wrong_cage_id,status,reason,user_id,scanned_at,received_at,out_at)
      values($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11,$12, case when $13 then now()-make_interval(mins=>$14::int) end, case when $13 then now()-make_interval(mins=>$14::int) end, case when $10='out' then now()-make_interval(mins=>$15::int) end)
      on conflict(wh,barcode) do nothing returning id,barcode`,
      [wh, String(880000 + n), town, who, addr, town ? 'H' + (5200 + n) : null, town ? (n % 9) + 0.5 : null, here ? cage : null, other?.id ?? null, status, status === 'aside' ? st : null, here ? user : null, here, min, out]);
    if (!p || !here) continue;
    if (status === 'aside') { await ev(st, p, null, user, min, 'scan', town); continue; }
    await ev('scanned', p, cage, user, min, 'scan', null);
    if (other) { await ev('wrong_cage', p, cage, user, min, 'pole', `${other.num}. ${other.name}`); continue; }
    await ev('placed', p, cage, user, min, 'scan', null);
    if (st === 'out') await ev('out', p, cage, null, out, 'scan', null);
  }
  return { n: COUNT, first: '880001', last: '880012' };
}
module.exports = { load, clear };
