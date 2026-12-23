// Database access. Postgres in production, an in-memory one for tests.
const SCHEMA = `
create table if not exists warehouses(
  id serial primary key, name text not null, join_code text unique not null,
  lw_base text, lw_key text, created_at timestamptz default now());
create table if not exists users(
  id serial primary key, wh int not null references warehouses(id), name text not null,
  role text not null check (role in ('worker','driver','manager')),
  pass text not null, active boolean default true, ver int default 1,
  fails int default 0, locked_until timestamptz, last_at timestamptz);
create unique index if not exists users_name on users(wh, name) where active;
create table if not exists cages(
  id serial primary key, wh int not null references warehouses(id), num int not null, name text not null,
  driver_id int references users(id), pole_key text unique, pole_seen timestamptz, active boolean default true);
create unique index if not exists cages_num on cages(wh, num) where active;
create table if not exists towns(
  wh int not null references warehouses(id), norm text not null, label text not null,
  cage_id int not null references cages(id), primary key(wh, norm));
create table if not exists pallets(
  id serial primary key, wh int not null references warehouses(id), name text not null, expected int not null,
  user_id int references users(id), opened_at timestamptz default now(), closed_at timestamptz);
create table if not exists pulls(
  id serial primary key, wh int not null references warehouses(id), cage_id int not null references cages(id),
  user_id int references users(id), expected int not null, counted int default 0,
  status text not null default 'open' check (status in ('open','gap','done')),
  manual int default 0, started_at timestamptz default now(), ended_at timestamptz);
create unique index if not exists pulls_open on pulls(cage_id) where status <> 'done';
create table if not exists parcels(
  id serial primary key, wh int not null references warehouses(id), barcode text not null,
  town text, order_ref text, kg numeric, lw_id text, pallet_ref text, demo boolean default false,
  cage_id int references cages(id), wrong_cage_id int references cages(id),
  status text not null default 'pending' check (status in ('pending','lit','in','out','aside')),
  reason text, user_id int references users(id), pallet_id int references pallets(id), pull_id int references pulls(id),
  created_at timestamptz default now(), scanned_at timestamptz, received_at timestamptz, out_at timestamptz,
  unique(wh, barcode));
create index if not exists parcels_status on parcels(wh, status);
create index if not exists parcels_received on parcels(wh, received_at);
create table if not exists events(
  id bigserial primary key, wh int not null references warehouses(id), ts timestamptz default now(),
  type text not null, barcode text, parcel_id int, cage_id int, user_id int, src text, note text, acked boolean default false);
create index if not exists events_ts on events(wh, ts);
create index if not exists events_parcel on events(parcel_id);
create table if not exists seen(
  wh int not null, cid text not null, result jsonb, ts timestamptz default now(), primary key(wh, cid));
alter table parcels add column if not exists recipient text;
alter table parcels add column if not exists address text;
alter table cages add column if not exists demo boolean default false;
alter table towns add column if not exists demo boolean default false;
`;

async function open(url) {
  let raw, transaction;
  if (url) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: url, max: 10, ssl: /\.render\.com/.test(url) ? { rejectUnauthorized: false } : undefined });
    pool.on('error', (e) => console.error('db pool', e.message));
    raw = pool;
    transaction = async (fn) => {
      const c = await pool.connect();
      try { await c.query('begin'); const r = await fn(c); await c.query('commit'); return r; }
      catch (e) { await c.query('rollback').catch(() => {}); throw e; }
      finally { c.release(); }
    };
    await pool.query(SCHEMA);
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    const lite = new PGlite();
    raw = lite;
    transaction = (fn) => lite.transaction((t) => fn(t));
    await lite.exec(SCHEMA);
  }
  const wrap = (q) => ({
    all: async (sql, p = []) => (await q.query(sql, p)).rows,
    one: async (sql, p = []) => (await q.query(sql, p)).rows[0],
    run: async (sql, p = []) => { await q.query(sql, p); }
  });
  return {
    ...wrap(raw),
    // One warehouse, one change at a time: two phones can never overwrite each other.
    lock: (wh, fn) => transaction(async (t) => { const d = wrap(t); await d.run('select pg_advisory_xact_lock($1)', [wh]); return fn(d); })
  };
}
module.exports = { open };
