// R2: изолированный контур на ЖИВУЩЕМ кластере 127.0.0.1:55432 (не приёмочная БД; не трогаем 5433; не останавливаем кластер).
// Проверка идентичности драйвером pg (node_modules/pg в workspace уже есть), запрет мутаций имени `vitauto_acceptance_1019`,
// создание 3 БД с суффиксом прогона UI02R1, повторная проверка принадлежности каждой созданной БД к кластеру 55432/pданные.
import { Client } from 'pg';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const RUN = 'ui02r1';
const HOST = '127.0.0.1'; const PORT = 55432; const USER = 'postgres';
const FORBIDDEN = ['vitauto_acceptance_1019', 'vitautoacceptance1019', 'vitauto_acceptance_1019'];
const WANTED = ['ui02_baseline_' + RUN, 'ui02_final_' + RUN, 'ui02_mutation_' + RUN] as const;

async function ident(client: Client): Promise<string> {
  const r = await client.query<{ c: string; p: string; d: string }>("select current_database() as c, inet_server_port()::text as p, current_setting('data_directory') as d;");
  return `${r.rows[0].c}|${r.rows[0].p}|${r.rows[0].d}`;
}
async function main() {
  mkdirSync(resolve(process.cwd(), '_work_ui02'), { recursive: true });
  const log: string[] = [];
  const envClient = new Client({ host: HOST, port: PORT, user: USER, database: 'postgres', password: process.env.PGPASSWORD ?? '' });
  let out = '';
  try { await envClient.connect();
    out = await ident(envClient);
    const [db, port, pgdata] = out.split('|');
    log.push('CLUSTER_IDENTITY=' + out);
    log.push('FORBIDDEN_ACCEPTANCE=' + (FORBIDDEN.includes(db) ? 'YES — refuse' : 'NO (connected to postgres control db, not acceptance)'));
    const ex = await envClient.query<{ datname: string }>("select datname from pg_database where datistemplate=false order by datname;");
    log.push('DATABASES_BEFORE=' + ex.rows.map((r) => r.datname).join(','));
    for (const name of WANTED) {
      if (FORBIDDEN.includes(name)) { log.push('REFUSED_CREATE_FORBIDDEN=' + name); continue; }
      const exists = ex.rows.some((r) => r.datname === name);
      if (!exists) { await envClient.query(`create database ${name};`); log.push('CREATED=' + name); } else { log.push('EXISTS_ALREADY=' + name); }
    }
    // изоляция каждой созданной БД
    for (const name of WANTED) { const c = new Client({ host: HOST, port: PORT, user: USER, database: name, password: process.env.PGPASSWORD ?? '' });
      try { await c.connect(); const id = await ident(c); log.push('ISOLATION_' + name + '=' + id.replace('|55432|', '|PORT_OK|')); await c.end(); } catch (e: any) { log.push('ISOLATION_ERR_' + name + '=' + (e.message ?? e)); } }
    await envClient.end();
  } catch (e: any) { log.push('CONTOUR_BLOCKED=' + (e.message ?? e)); }
  writeFileSync(resolve(process.cwd(), '_work_ui02', 'contour-ui02r1.txt'), log.join('\n'), 'utf8');
  console.log(log.join('\n').slice(0, 1200));
}
main().catch((e) => console.log('FATAL ' + (e.message ?? e)));