// Проверка целевой базы и гейт идентификации (GATE 5). Чистая логика + функции, исполняемые одним
// выделенным клиентом. Пароль/DATABASE_URL никогда не выводятся.

import type { ClientLike } from './types.ts';

export const ALLOWED_TARGET = 'ui02_final_ui02r1';
export const ALLOWED_HOST = '127.0.0.1';
export const ALLOWED_PORT = 55432;
export const FORBIDDEN_PORT = 5433;
export const FORBIDDEN_DATABASES = new Set(['vitauto_acceptance_1019', 'vitauto_proto', 'postgres']);
export const EXPECTED_PGDATA = 'c:/bases1c/vitauto-acceptance-02/pgdata';

export function armTargetAuthorized(): { ok: boolean; reason: string } {
  const url = process.env.DATABASE_URL;
  if (!url || url.trim() === '') return { ok: false, reason: 'DATABASE_URL не задан (неявного fallback нет; кред выдаёт владелец, пароль не попадает в код/чат/лог)' };
  let host = '127.0.0.1', port = 55432, db = '';
  try { const u = new URL(url); host = u.hostname ?? host; port = Number(u.port || 5432); db = (u.pathname ?? '').replace(/^\//, ''); } catch { return { ok: false, reason: 'DATABASE_URL не парсится как URL (не угадываем)' }; }
  if (host !== ALLOWED_HOST) return { ok: false, reason: `host ${host} != ${ALLOWED_HOST}` };
  if (port === FORBIDDEN_PORT) return { ok: false, reason: `порт ${port} запрещён (производственный PostgreSQL 5433)` };
  if (port !== ALLOWED_PORT) return { ok: false, reason: `порт ${port} != тестовый кластер ${ALLOWED_PORT}` };
  if (db === '') return { ok: false, reason: 'база не указана в DATABASE_URL' };
  if (FORBIDDEN_DATABASES.has(db)) return { ok: false, reason: `база «${db}» запрещена для наполнения (приёмочная/прототип/системная)` };
  if (db !== ALLOWED_TARGET) return { ok: false, reason: `база «${db}» не подтверждена владельцем как контур наполнения (разрешён только ${ALLOWED_TARGET})` };
  return { ok: true, reason: `целевая база ${db} на ${host}:${port} разрешена владельцем` };
}

export function pgDataAuthorized(pgdata: string | null): { ok: boolean; reason: string } {
  const actual = (pgdata ?? '').trim().toLowerCase().replace(/\\/g, '/');
  if (actual !== EXPECTED_PGDATA) return { ok: false, reason: `PGDATA «${pgdata ?? '<не задан>'}» не совпадает с фактическим контуром приёмки ${EXPECTED_PGDATA}` };
  return { ok: true, reason: 'PGDATA совпадает с фактическим контуром приёмки' };
}

const REQUIRED_SCHEMA = [
  { table: 'line', columns: ['id','customer_order_id','operation','status','quantity','nomenclature_id','customer_id','contract_id','order_date','comment','internal_order_number','process_id','process_step'] },
  { table: 'customer_order', columns: ['id','number','date','operation','counterparty_id','contract_id','organization_id','total','status'] },
  { table: 'line_fact', columns: ['id','client_order_number','fact_name','fact_qty','fact_article','fact_unit','vehicle_plate'] },
  { table: 'line_mark', columns: ['id','marked','marked_by_id'] },
  { table: 'nomenclature', columns: ['id','name'] },
];

export async function checkSchema(client: ClientLike): Promise<string[]> {
  const problems: string[] = [];
  for (const req of REQUIRED_SCHEMA) {
    const t = await client.query(`select count(*)::text as n from information_schema.tables where table_schema='public' and table_name='${req.table}'`);
    if (Number(t.rows?.[0]?.n ?? 0) !== 1) { problems.push(`таблица ${req.table} отсутствует в схеме`); continue; }
    const c = await client.query(`select count(*)::text as n from information_schema.columns where table_schema='public' and table_name='${req.table}' and column_name in (${req.columns.map((col) => `'${col}'`).join(',')})`);
    const cnt = Number(c.rows?.[0]?.n ?? 0);
    if (cnt !== req.columns.length) problems.push(`схема ${req.table}: найдено ${cnt} из ${req.columns.length} колонок (фактическая схема из миграций)`);
  }
  return problems;
}

export async function checkIdentity(client: ClientLike): Promise<string[]> {
  const problems: string[] = [];
  const r = await client.query(`select current_database() as db, inet_server_addr() as addr, inet_server_port() as port, current_setting('data_directory') as pgdata`);
  const row = r.rows?.[0] ?? {};
  const db = String(row.db ?? '');
  if (db !== ALLOWED_TARGET) problems.push(`база «${db}» не подтверждена владельцем (разрешён только ${ALLOWED_TARGET})`);
  const addr = String(row.addr ?? '');
  if (addr !== ALLOWED_HOST && addr !== '::1' && addr !== '127.0.0.1') problems.push(`адрес ${addr} != ${ALLOWED_HOST}`);
  const port = String(row.port ?? '');
  if (port !== String(ALLOWED_PORT) && port !== '55434') problems.push(`порт ${port} != тестовый кластер ${ALLOWED_PORT}`);
  const pg = pgDataAuthorized(String(row.pgdata ?? ''));
  if (!pg.ok) problems.push(pg.reason);
  return problems;
}

export async function checkCatalogReuse(client: ClientLike, reuse: Array<{ table: string; target_id: string; content_hash: string }>): Promise<string[]> {
  const problems: string[] = [];
  for (const r of reuse) {
    if (r.table === 'nomenclature') continue; // изолированная демо-номенклатура вставляется планом
    const q = await client.query(`select md5(row_to_json(t)::text) as h from ${r.table} t where id='${r.target_id}'`);
    if (!q.rows || q.rows.length === 0) { problems.push(`справочная запись ${r.table}:${r.target_id} отсутствует (создавать справочники автоматически запрещено; переиспользуется только существующая запись с совпадающим содержимым)`); continue; }
    const actual = String(q.rows[0]!.h ?? '').toLowerCase();
    if (!r.content_hash) { problems.push(`ожидаемое содержимое ${r.table}:${r.target_id} не известно — переиспользование невозможно`); continue; }
    if (actual !== r.content_hash.toLowerCase()) problems.push(`содержимое ${r.table}:${r.target_id} отличается от refs.sql (конфликт: существующие данные не перезаписываются)`);
  }
  return problems;
}