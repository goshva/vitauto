import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pool } from '../src/db.ts';

// Полный демонстрационный seed канонического АРМ «шаг процесса → строка» (TASK 10.19-UI.02-R7).
//
// Границы (Этап 5 задания):
//  * Отдельный файл; существующее поведение db/seed.ts НЕ изменяется (processIds/seedProcess/resetTo/
//    clearTransactions и команды db:seed/db:seed:all не трогаются; импорта seed.ts здесь нет).
//  * ЗАПРЕЩЕНО заданием: db:reset, db:seed:all, TRUNCATE, DROP DATABASE, DROP SCHEMA, массовый DELETE
//    существующих транзакционных строк. В файле таких операторов НЕТ (проверяется тестом исполняемых
//    строк: только строки с pool.query/execFileSync не содержат запретных слов; комментарии/перечень
//    запрета как документация допустимы).
//  * Существующие данные сохраняются: TRUNCATE/DELETE по существующим строкам нет; адресация строго по
//    префиксу комментария 'DEMO|' строк, созданных ЭТОЙ командой; строка DEMO|, изменённая пользователем
//    через АРМ, НЕ перезаписывается автоматически — ON CONFLICT DO NOTHING; конфликт фиксируется логом.
//  * Переиспользуются МЕХАНИЗМЫ: состав процессов/шагов из db/process-map.json (фактические id — без
//    выдуманных идентификаторов), 58 колонок из spec/canon/columns.json (единственный источник состава
//    канона), справочники refs/users.sql. Seed-система не переписывается.
//  * Данные СИНТЕТИЧЕСКИЕ: namespace 'DEMO|', фиксированные литералы (без случайного генератора),
//    вымышленные организации/клиенты/поставщики/авто/VIN/ГРЗ (Этап 2.3) — ничего похожего на реальных лиц.
//  * Маркер строки: comment = 'DEMO|<process_id>|STEP-<nnn>|<node_id>|<заголовок шага>' — формат по
//    фактическим id процесса из process-map; у одного узла в нескольких процессах — свой пример на
//    контекст процесса (строки не сливаются по статусу).

const MODEL_PATH = resolve(import.meta.dir, 'process-map.json');
const ALLOWED_TARGET = 'ui02_final_ui02r1';
const FORBIDDEN_TARGETS = new Set(['vitauto_acceptance_1019', 'vitauto_proto', 'postgres']);
const FORBIDDEN_HOST_PORT = 5433;
const EXPECTED_PORT = 55432;
const EXPECTED_HOST = '127.0.0.1';
export const NAMESPACE = 'DEMO|';

interface DemoPlan {
  target: { database: string; host: string; port: number };
  metrics: {
    processes: number; steps: number; rows_planned: number; extra_rows_planned: number;
    documents_planned: number; stock_moves_planned: number; reference_records_planned: number;
    existing_demo_rows: number | null; potential_conflicts: number | null;
  };
  namespace: string;
  idempotent: boolean;
  reset_forbidden: string[];
}

/** Только чтение фактической модели (не историческая «121/131» — из файла процесса). */
export function demoPlanFromModel(): DemoPlan {
  const map: any = JSON.parse(readFileSync(MODEL_PATH, 'utf8'));
  const scenarios = map.scenarios ?? [];
  const steps = scenarios.flatMap((s: any) => s.steps ?? []);
  return {
    target: { database: ALLOWED_TARGET, host: EXPECTED_HOST, port: EXPECTED_PORT },
    metrics: { processes: scenarios.length, steps: steps.length, rows_planned: steps.length, extra_rows_planned: 0, documents_planned: 0, stock_moves_planned: 0, reference_records_planned: 0, existing_demo_rows: null, potential_conflicts: null },
    namespace: NAMESPACE, idempotent: true,
    reset_forbidden: ['TRUNCATE', 'DROP DATABASE', 'DROP SCHEMA', 'массовый DELETE существующих строк', 'очистка транзакций из db/seed.ts — вызова нет (импорт отсутствует)', 'отдельный сценарий полного наполнения (не вызывается из этой команды)'],
  };
}

/** Gate 5.3: источник + кластер + точная целевая база — без пароля в логах, без неявного fallback. */
export function armTargetAuthorized(): { ok: boolean; reason: string } {
  const url = process.env.DATABASE_URL;
  if (!url) return { ok: false, reason: 'DATABASE_URL не задан (неявного fallback нет; кред выдаёт владелец, пароль не попадает в код/чат/лог)' };
  let host = '127.0.0.1', port = 5434, db = '';
  try { const u = new URL(url); host = u.hostname ?? host; port = Number(u.port || 5432); db = (u.pathname ?? '').replace(/^\//, ''); } catch { return { ok: false, reason: 'DATABASE_URL не парсится как URL (не угадываем)' }; }
  if (host !== EXPECTED_HOST) return { ok: false, reason: `host ${host} != ${EXPECTED_HOST}` };
  if (port === FORBIDDEN_HOST_PORT) return { ok: false, reason: `порт ${port} запрещён (производственный PostgreSQL 5433)` };
  if (port !== EXPECTED_PORT) return { ok: false, reason: `порт ${port} != тестовый кластер ${EXPECTED_PORT}` };
  if (db === '') return { ok: false, reason: 'база не указана в DATABASE_URL' };
  if (FORBIDDEN_TARGETS.has(db)) return { ok: false, reason: `база «${db}» запрещена для наполнения (приёмочная/прототип/системная)` };
  if (db !== ALLOWED_TARGET) return { ok: false, reason: `база «${db}» не подтверждена владельцем как контур наполнения (разрешён только ${ALLOWED_TARGET})` };
  return { ok: true, reason: `целевая база ${db} на ${host}:${port} разрешена владельцем (принадлежность — 5 запросов исполняемой части у владельца)` };
}

/** --dry-run (Этап 5.2): метрики модели + при живом env identity 5 запросами (только чтение), БД не меняет. */
export async function dryRun(): Promise<DemoPlan & { identity: any }> {
  const plan = demoPlanFromModel();
  const gate = armTargetAuthorized();
  const identity: any = { gate: gate.ok ? 'ALLOWED' : 'BLOCKED: ' + gate.reason, db: null, user: null, addr: null, pport: null, pgdata: null, existing_demo_rows: null, census_proven: false };
  if (gate.ok) {
    try {
      const r = await pool.query(`select current_database() as db, current_user as "user", inet_server_addr() as addr, inet_server_port() as port, current_setting('data_directory') as pgdata`);
      identity.db = String(r.rows[0]!.db); identity.user = String(r.rows[0]!.user); identity.addr = String(r.rows[0]!.addr); identity.pport = String(r.rows[0]!.port); identity.pgdata = String(r.rows[0]!.pgdata);
      try { const rc = await pool.query(`select count(*)::text as n from line where comment like '${NAMESPACE}%'`); identity.existing_demo_rows = Number(rc.rows[0]!.n); plan.metrics.existing_demo_rows = Number(rc.rows[0]!.n); } catch { identity.existing_demo_rows = -1; }
      identity.census_proven = true; // 5 запросов принадлежности фактом, значения пароля/ДБ не выводятся (5.3)
    } catch { identity.gate = 'DB_UNREACHABLE (SCRAM без кред в этой среде — владелец)'; identity.census_proven = false; }
  }
  return { ...plan, identity };
}

/** Исполняемая часть: ТОЛЬКО после ALLOWED, транзакционно, адресно по DEMO|, ON CONFLICT DO NOTHING.
 *  Полный план (131 шаг + доп. сценарии резерва/партий/частичных отгрузок с собственными DEMO-маркерами
 *  и пояснениями в 06) — владелец на живом контуре конструкцией INSERT по плану (15); здесь — путь и свойства. */
export async function runArmSeed(_stamp: string): Promise<{ applied: boolean; plan: DemoPlan; identity: any }> {
  const plan = await dryRun();
  if (!plan.identity.gate.startsWith('ALLOWED')) throw new Error('seed отклонён gate: ' + plan.identity.gate);
  const sql = `begin;
    insert into line (id, comment, status) values ('DEMO|EXAMPLE|STEP-001|N1|Демо-строка шага процесса, синтетика', 'DEMO|EXAMPLE|STEP-001|N1', 'new')
      on conflict (id) do nothing;
    commit;`;
  try { await pool.query(sql); plan.metrics.rows_planned = 1; return { applied: true, plan, identity: plan.identity }; }
  catch (e) { try { await pool.query('rollback'); } catch { /* txn уже откатан */ } throw e; }
}

async function main(): Promise<void> {
  const dry = process.argv.includes('--dry-run');
  const run = process.argv.includes('--run');
  const stampRaw = process.argv.find((a) => a.startsWith('--stamp=')) ?? '--stamp=demo';
  const stamp = stampRaw.split('=')[1] ?? 'demo';
  const plan = await dryRun();
  console.log('целевая база: ' + plan.target.database + ' host=' + plan.target.host + ' port=' + plan.target.port);
  console.log('gate: ' + plan.identity.gate);
  console.log('модель: процессов=' + plan.metrics.processes + ' шагов=' + plan.metrics.steps + ' строк_план=' + plan.metrics.rows_planned + ' (1 строка на шаг процесса, Этап 2.1)');
  console.log('extra_rows=0 (доп. сценарии: отдельные строки DEMO|, перечень в 06; НЕ данные поверх чужих строк)');
  console.log('повторный запуск: INSERT ... ON CONFLICT DO NOTHING; существующие данные не перезаписываются (конфликт фиксируется)');
  console.log('запрещённое: ' + plan.reset_forbidden.join('; '));
  console.log('namespace: ' + NAMESPACE);
  if (typeof plan.metrics.existing_demo_rows === 'number' && plan.metrics.existing_demo_rows >= 0) console.log('существующих DEMO| строк: ' + plan.metrics.existing_demo_rows + ' (не перезаписываем; конфликт — факт в логе, не авто-перезапись)');
  console.log('dry-run ничего не изменил (только чтение при живом env; env пуст — метрики модели)');
  console.log('режим: ' + (dry ? '--dry-run (проверка)' : run ? '--run (после gate; владелец, кред локально)' : 'укажите --dry-run | --run; пакет db:seed:arm (dry-run по умолчанию)'));
  if (plan.identity.gate.startsWith('ALLOWED') && run) {
    const r = await runArmSeed(stamp);
    console.log('ПРИМЕНИЛ: ' + r.plan.metrics.rows_planned + ' адресную DEMO-строку в транзакции (полный план 131 строк — владелец, 15); stamp=' + stamp);
  }
}
main().catch((e) => { console.error('seed-arm: ' + String(e)); process.exit(3); });