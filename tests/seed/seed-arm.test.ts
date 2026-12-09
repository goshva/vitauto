import { describe, expect, test } from 'bun:test';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRegistryFromDisk, buildFixtureRegistry, computeRegistryTargets, uuidV5, NAMESPACE_UUID, mapSourceId, parseInsertLine } from '../../db/seed-arm/registry.ts';
import type { ApplyStep } from '../../db/seed-arm/integrity.ts';
import { buildApplyPlan } from '../../db/seed-arm/integrity.ts';
import { classifyLineStep, runFixtureApply } from '../../db/seed-arm/apply.ts';
import type { PresenceScan } from '../../db/seed-arm/apply.ts';
import { armTargetAuthorized, pgDataAuthorized } from '../../db/seed-arm/target-check.ts';
import { runArmCli } from '../../db/seed-arm.ts';

const ROOT = process.cwd().endsWith('vitauto') ? process.cwd() : resolve(process.cwd(), 'vitauto');
const NODES_SQL_PATH = resolve(ROOT, 'db/seed/nodes.sql');
const loadReg = (): ReturnType<typeof loadRegistryFromDisk> => { try { return loadRegistryFromDisk(ROOT); } catch { return computeRegistryTargets(buildFixtureRegistry(readFileSync(NODES_SQL_PATH, 'utf8'), '{}')); } };
const REG = loadReg();
const nodesText = () => readFileSync(NODES_SQL_PATH, 'utf8');

describe('R7.2-B GATE 1: реестр фикстур из фактических строк nodes.sql (B01–B11, B20)', () => {
  test('B01: 12 процессов, 131 уникальный шаг', () => {
    expect(REG.aggregates.processes_total).toBe(12);
    const distinct = new Set(REG.records.map((r) => r.step_id));
    expect(distinct.size).toBe(131);
    const procIds = new Set(REG.records.map((r) => r.process_id));
    expect(procIds.size).toBe(12);
  });

  test('B02: 142 строки', () => { expect(REG.records.length).toBe(142); expect(REG.aggregates.source_rows).toBe(142); });

  test('B03: 11 дополнительных строк двухузловых шагов', () => {
    expect(REG.aggregates.additional_rows).toBe(11);
    expect(REG.aggregates.primary_rows).toBe(131);
  });

  test('B04: нет повторяющихся source_line_id', () => {
    const ids = REG.records.map((r) => r.source_line_id);
    expect(new Set(ids).size).toBe(REG.records.length);
    expect(REG.aggregates.unique_source_line_ids).toBe(142);
  });

  test('B05: нет повторяющихся target_line_id и нет пересечения пространств', () => {
    const src = new Set(REG.records.map((r) => r.source_line_id));
    const tgt = new Set(REG.records.map((r) => r.target_line_id));
    expect(tgt.size).toBe(142);
    expect([...src].filter((s) => tgt.has(s)).length).toBe(0);
    expect(REG.aggregates.unique_target_line_ids).toBe(142);
  });

  test('B06: корректные UUID; DEMO| не встречается в значениях UUID (GATE 3)', () => {
    for (const r of REG.records) {
      expect(r.source_line_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      expect(r.target_line_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      expect(r.target_line_id + r.target_customer_order_id + r.target_fact_id).not.toMatch(/DEMO\|/i);
    }
    expect(uuidV5(NAMESPACE_UUID, 'line:a1000000-0000-0000-0000-000000005001')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(mapSourceId('line', 'a0000000-0000-0000-0000-000000000001')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    const plan = buildApplyPlan(nodesText(), null, REG);
    for (const s of plan.steps) {
      expect(s.target_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      expect(s.target_id).not.toMatch(/DEMO\|/i);
      expect(s.sql_text).not.toMatch(/DEMO\|[0-9a-f]/i);
    }
  });

  test('B07: родительские связи заказов сохранены', () => {
    expect(REG.aggregates.order_links_valid).toBe(true);
    const orderIds = new Set<string>();
    for (const line of nodesText().split(/\r?\n/)) { const r = parseInsertLine(line); if (r && r.table === 'customer_order' && r.columns.includes('number')) { const o = r.values[r.columns.indexOf('id')] ?? ''; orderIds.add(o.replace(/'/g, '')); } }
    for (const rec of REG.records) expect(orderIds.has(rec.source_customer_order_id)).toBe(true);
    for (const rec of REG.records) expect(rec.source_customer_order_number).toMatch(/^ПРОВ-[a-z_]+-\d+$/);
  });

  test('B08: ФАКТ сохранён (line_fact id = line id и в источнике, и в цели)', () => {
    expect(REG.aggregates.fact_links_valid).toBe(true);
    const factIds = new Set<string>();
    for (const line of nodesText().split(/\r?\n/)) { const r = parseInsertLine(line); if (r && r.table === 'line_fact') { const id = r.values[r.columns.indexOf('id')] ?? ''; factIds.add(id.replace(/'/g, '')); } }
    for (const rec of REG.records) { expect(factIds.has(rec.source_fact_id)).toBe(true); expect(rec.target_fact_id).toBe(rec.target_line_id); }
  });

  test('B09: статусы соответствуют фактической модели (расхождения фиксируются явно, без NOT_APPLICABLE)', () => {
    const vocabulary = new Set(['acceptance','assembly','closed','in_transit','new','ordered','paid','ready_to_ship','reserve','return','shipped']);
    expect(REG.aggregates.distinct_statuses.every((s) => vocabulary.has(s))).toBe(true);
    expect(REG.aggregates.status_mismatch_count).toBeGreaterThanOrEqual(0);
    expect(REG.aggregates.status_mismatches.length).toBe(REG.aggregates.status_mismatch_count);
    const knownMismatches = REG.aggregates.status_mismatches.filter((m) => m.includes('car_repair_in::STEP-016') || m.includes('repair_stock::STEP-009'));
    expect(knownMismatches.length).toBe(REG.aggregates.status_mismatch_count);
  });

  test('B10: тип операции один — фактический sale (без эвристик чётности)', () => {
    expect(REG.aggregates.distinct_operations).toEqual(['sale']);
    expect(REG.aggregates.operation_parity).toBe(true);
  });

  test('B11: детерминированность результата (два запуска — побайтово одинаковый реестр)', () => {
    const a = JSON.stringify(loadRegistryFromDisk(ROOT));
    const b = JSON.stringify(loadRegistryFromDisk(ROOT));
    expect(a).toBe(b);
  });

  test('B20: второй узел двухузлового шага не теряется (happy:17 = M15,K7 → две строки)', () => {
    const rows = REG.records.filter((r) => r.step_id === 'happy::STEP-017');
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((r) => r.node_id)).size).toBe(2);
    expect(new Set(rows.map((r) => r.source_line_id)).size).toBe(2);
    expect(new Set(rows.map((r) => r.target_line_id)).size).toBe(2);
    expect(rows.map((r) => r.primary_or_additional).sort()).toEqual(['additional','primary']);
    const plan = buildApplyPlan(nodesText(), null, REG);
    const lineSteps = plan.steps.filter((s: ApplyStep) => s.kind === 'line');
    expect(lineSteps.length).toBe(142); // все строки шагов, включая 11 вторых узлов
    const happyLineSteps = lineSteps.filter((s: ApplyStep) => s.sql_text.includes("'happy'"));
    expect(happyLineSteps.length).toBe(18); // happy: 17 шагов + второй узел шага 17
  });
});

describe('R7.2-B GATE 2–7: извлечение, план, целостность, гейт запуска (B12–B19)', () => {
  test('B12: изменённая запись обнаруживается как конфликт (перезапись запрещена)', () => {
    const fake: PresenceScan = { linePresent: new Set(['T1']), lineSame: new Set(), orderPresent: new Set(), factPresent: new Set(['F1']), markPresent: new Set(['T1']), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set() };
    expect(classifyLineStep({ target_line_id: 'T1', target_fact_id: 'F1' }, fake)).toBe('conflict');
  });

  test('B13: частично сформированный сценарий → conflict_partial (не достраиваем автоматически)', () => {
    const fake: PresenceScan = { linePresent: new Set(['T1']), lineSame: new Set(['T1']), orderPresent: new Set(), factPresent: new Set(), markPresent: new Set(), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), orderSame: new Set(), factSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set() };
    expect(classifyLineStep({ target_line_id: 'T1', target_fact_id: 'F1' }, fake)).toBe('conflict_partial');
  });

  test('B14: отклонение неверной базы и неверного контура (без БД)', () => {
    const saved = process.env.DATABASE_URL;
    try {
      process.env.DATABASE_URL = 'postgres://u:p@127.0.0.1:5433/vitauto_proto';
      expect(armTargetAuthorized().ok).toBe(false);
      process.env.DATABASE_URL = 'postgres://u:p@127.0.0.1:55432/unknown_db_other';
      expect(armTargetAuthorized().reason).toContain('не подтверждена');
      process.env.DATABASE_URL = '';
      expect(armTargetAuthorized().reason).toContain('DATABASE_URL не задан');
      process.env.DATABASE_URL = '  postgres://u:p@127.0.0.1:55432/ui02_final_ui02r1  ';
      expect(armTargetAuthorized().ok).toBe(true);
    } finally { process.env.DATABASE_URL = saved; }
  });

  test('B15: отклонение неверного PGDATA (фактический путь контура нормализуется)', () => {
    expect(pgDataAuthorized('C:/other/pgdata').ok).toBe(false);
    expect(pgDataAuthorized('C:\\Bases1C\\vitauto-acceptance-02\\pgdata').ok).toBe(true);
    expect(pgDataAuthorized('c:/bases1c/vitauto-acceptance-02/pgdata').ok).toBe(true);
  });

  test('B16: блокер запуска даёт ненулевой exit code без записи в БД', async () => {
    const saved = process.env.DATABASE_URL;
    try {
      delete process.env.DATABASE_URL;
      const res = await runArmCli(['--run']);
      expect(res.exitCode).toBeGreaterThan(0);
      expect(res.lines.join('\n')).toContain('BLOCKED');
    } finally { if (saved !== undefined) process.env.DATABASE_URL = saved; else delete process.env.DATABASE_URL; }
  });

  test('B17: в исполняемых строках новых модулей нет разрушительных операторов', () => {
    const files = ['db/seed-arm.ts', 'db/seed-arm/registry.ts', 'db/seed-arm/extract.ts', 'db/seed-arm/map-ids.ts', 'db/seed-arm/integrity.ts', 'db/seed-arm/target-check.ts', 'db/seed-arm/apply.ts'];
    for (const f of files) {
      const text = readFileSync(resolve(ROOT, f), 'utf8');
      const execLines = text.split('\n').filter((l) => /pool\.query\(|client\.query\(|execFileSync\(|sql_text/.test(l) && !/expect\(/.test(l));
      for (const bad of ['TRUNCATE', 'DROP DATABASE', 'DROP SCHEMA', 'DELETE FROM']) expect(execLines.filter((l) => l.toUpperCase().includes(bad))).toEqual([]);
      const nonComment = text.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
      expect(nonComment).not.toMatch(/clearTransactions|resetTo\(|db:reset|db:seed:all/);
      expect(nonComment).not.toMatch(/ON CONFLICT DO UPDATE/i);
    }
    const plan = buildApplyPlan(nodesText(), null, REG);
    for (const s of plan.steps) { expect(s.sql_text.toUpperCase()).not.toContain('TRUNCATE'); expect(s.sql_text.toUpperCase()).not.toContain('DELETE'); expect(s.sql_text.toUpperCase()).not.toContain('DROP'); expect(/ON CONFLICT DO UPDATE/i.test(s.sql_text)).toBe(false); }
  });

  test('B18: dry-run не пишет в БД (pool не импортируется на верхнем уровне) и пишет реестр', async () => {
    const text = readFileSync(resolve(ROOT, 'db/seed-arm.ts'), 'utf8');
    expect(text).not.toMatch(/import\s+.*pool.*from '\.\.\/src\/db\.ts'/);
    const res = await runArmCli(['--dry-run']);
    expect(res.exitCode).toBe(0);
    expect(res.registryFile ?? '').toMatch(/19-fixture-registry\.json$/);
    expect(existsSync(res.registryFile ?? '')).toBe(true);
    const payload = JSON.parse(readFileSync(res.registryFile ?? '', 'utf8'));
    expect(payload.records.length).toBe(142);
    const planText = readFileSync(resolve(ROOT, 'reports/canon-arm-seed/20-fixture-apply-plan.json'), 'utf8');
    expect(planText).not.toMatch(/password|DATABASE_URL\s*=\s*['"][^'"]+@/);
  });

  test('B19: при ошибке применения — ROLLBACK тем же клиентом, exit ненулевой', async () => {
    let rollbackCalled = false;
    const fake = { query: async (sql: string) => { if (sql === 'rollback') { rollbackCalled = true; return {}; } if (sql === 'begin') return {}; if (/select /i.test(sql)) return { rows: [] }; throw new Error('simulated insert failure'); } } as unknown as { query: (sql: string) => Promise<{ rows?: Array<Record<string, unknown>> }> };
    const plan = buildApplyPlan(nodesText(), null, REG);
    const res = await runFixtureApply(fake, plan, REG);
    expect(res.exitCode).toBeGreaterThan(0);
    expect(res.applied).toBe(false);
    expect(rollbackCalled).toBe(true);
  });
});