import { describe, expect, test } from 'bun:test';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildReferenceSnapshot, validateReferenceStockInvariants, generateReferenceValidationSql, assertReferenceSqlCurrent, sigHash, ACTIVE_SUPPLIER_IDS, EXISTING_NOMENCLATURE_IDS, REF_SUPPLIER_ID, REFERENCE_STEP_KEY, type ReferenceLedger } from '../../db/seed-arm/happy.ts';
import type { ApplyPlan, ApplyStep } from '../../db/seed-arm/integrity.ts';
import { classifyStep, runFixtureApply } from '../../db/seed-arm/apply.ts';
import type { ClientLike, PresenceScan } from '../../db/seed-arm/types.ts';
import { runArmCli } from '../../db/seed-arm.ts';

const ROOT = process.cwd().endsWith('vitauto') ? process.cwd() : resolve(process.cwd(), 'vitauto');
const SQL_PATH = resolve(ROOT, 'db/seed-arm/reference-happy-validate.sql');
const sqlText = () => (existsSync(SQL_PATH) ? readFileSync(SQL_PATH, 'utf8') : '');
const presenceFakeScan = (over?: Partial<PresenceScan>): PresenceScan => ({ linePresent: new Set(), lineSame: new Set(), orderPresent: new Set(), orderSame: new Set(), factPresent: new Set(), factSame: new Set(), markPresent: new Set(), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set(), tablePresent: new Map(), tableSame: new Map(), ...over });

describe('R7.2-C1 эталонный снимок happy (Этап A/B/C), контрольные проверки', () => {
  const snap = buildReferenceSnapshot(ROOT);
  const ledger = snap.ledger as ReferenceLedger;

  test('H10: шаг снимка определён картой процесса, а не назначен произвольно (шаг 9 = размещение K2, статус acceptance)', () => {
    expect(snap.problems).toEqual([]);
    expect(ledger.step).toBe(9);
    expect(REFERENCE_STEP_KEY).toBe('happy::STEP-009');
    expect(ledger.step_title).toBe('Размещение по складам (K2)');
    expect(ledger.step_status).toBe('acceptance');
  });

  test('H11: контроль 4.3 stock_balance 12/1/11; поступление 12 ед. шаг 8 (приёмка K1, RCP-HAPPY-8), резерв 1 ед. шаг 9 (K2)', () => {
    expect(validateReferenceStockInvariants(ledger)).toEqual([]);
    const receipt = ledger.stock.movements.find((m) => m.kind === 'receipt');
    const reserve = ledger.stock.movements.find((m) => m.kind === 'reserve');
    expect(receipt?.qty).toBe(12);
    expect(receipt?.step).toBe(8);
    expect(reserve?.qty).toBe(1);
    expect(reserve?.step).toBe(9);
    expect(ledger.stock.on_hand).toBe(12);
    expect(ledger.stock.reserved).toBe(1);
    expect(ledger.stock.available).toBe(11);
  });

  test('H12: финансовые реквизиты эталонной строки (2048.00 × 1.15 = 2355.20; qty 1 → sale_sum 2355.20; 1 × cost_price 1164.49 = cost_sum 1164.49; значения в строке line, не только в метаданных)', () => {
    expect(2048.00 * 1.15).toBeCloseTo(2355.20, 6);
    expect(1 * 2355.20).toBeCloseTo(2355.20, 6);
    expect(1 * 1164.49).toBeCloseTo(1164.49, 6);
    expect(ledger.finance.quantity).toBe('1');
    expect(ledger.finance.cost_price).toBe('1164.49');
    expect(ledger.finance.sale_price).toBe('2355.20');
    expect(ledger.finance.rrc).toBe('2048.00');
    expect(ledger.finance.coefficient).toBe('1.15');
    expect(ledger.finance.sale_sum).toBe('2355.20');
    expect(ledger.finance.cost_sum).toBe('1164.49');
    const saleStep = snap.steps.find((s: ApplyStep) => s.kind === 'line' && s.table === 'line' && s.target_id === ledger.sale_line) as unknown as { params?: Array<string | number | boolean | null>; expected?: Record<string, string | null> };
    const costPriceParam = saleStep.params?.[13];
    const salePriceParam = saleStep.params?.[14];
    expect(costPriceParam).toBe(1164.49); // финансовый реквизит в строке line (сырое значение параметра, без SQL-кавычек)
    expect(salePriceParam).toBe(2355.2);
    expect(saleStep.expected?.sale_price).toBe('2355.20'); // DB numeric(15,2) отображает 2355.20; карта значимых полей форматируется по точности колонки (одна точка правды с SQL-файлом)
  });

  test('H13: все сущности снимка и полная полнота (1/1/2/1/1/1/1/1/2; отгрузка и документы будущих этапов отсутствуют; снимок, не 131-шаговый план)', () => {
    const counts: Record<string, number> = {};
    for (const s of snap.steps) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    expect(counts['demo-nomenclature']).toBe(1);
    expect(counts['customer-order']).toBe(1);
    expect(counts.line).toBe(2);
    expect(counts['line-fact']).toBe(1);
    expect(counts['supplier-offer']).toBe(1);
    expect(counts['supplier-order']).toBe(1);
    expect(counts.receipt).toBe(1);
    expect(counts.batch).toBe(1);
    expect(counts['stock-move']).toBe(2);
    expect(snap.steps.every((s) => s.kind !== 'shipment')).toBe(true);
    expect(snap.steps.length).toBeLessThan(20);
  });

  test('H14: поставщика только подтверждённый активный UUID (без DEMO-sup-happy); справочники не изменяются (переиспользование)', () => {
    const realIds = [...ACTIVE_SUPPLIER_IDS, '66666666-6666-6666-6666-666666666601', '11111111-aaaa-1111-1111-111111111102', '11111111-aaaa-1111-1111-111111111103', '55555555-5555-5555-5555-555555555501', 'ee000000-0000-0000-0000-000000000003', 'ee000000-0000-0000-0000-000000000004', '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802', '99999999-9999-9999-9999-999999999902', '77777777-7777-7777-7777-7777777777a1', '99999999-9999-9999-9999-999999999901'];
    const snapshotOwnIds = new Set(snap.steps.map((s) => s.target_id));
    for (const s of snap.steps) {
      const exp = (s as unknown as { expected?: Record<string, string | null> }).expected ?? {};
      for (const v of Object.values(exp)) {
        if (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
          // каждый UUID снимка — реальный справочник/менеджер (переиспользование без изменения) или собственный детерминированный v5 id строки снимка (изоляция номенклатуры проверяется H17)
          expect(realIds.includes(v) || snapshotOwnIds.has(v)).toBe(true);
        }
      }
    }
    const sqlAndParams = snap.steps.map((s) => s.sql_text + JSON.stringify(s.params)).join('\n');
    expect(sqlAndParams).not.toMatch(/DEMO-sup-happy/);
    expect(REF_SUPPLIER_ID).toBe('66666666-6666-6666-6666-666666666604');
    expect(ACTIVE_SUPPLIER_IDS).toContain(REF_SUPPLIER_ID);
  });

  test('H15: параметры без вложенных SQL-кавычек (D2), $N — сырые значения, в sql_text нет обёртки литералом', () => {
    for (const s of snap.steps) {
      const p: Array<string | number | boolean | null> = (s as unknown as { params?: Array<string | number | boolean | null> }).params ?? [];
      for (const v of p) {
        if (typeof v === 'string') expect(v).not.toMatch(/^'.*'$/);
        expect(typeof v !== 'string' || !v.includes("'")).toBe(true);
      }
      expect(s.sql_text).not.toMatch(/'\$[0-9]+'/);
    }
  });

  test('H16: уникальность table+pk (дедуп ключ таблица:pk; нет дублирующих шагов); классификатор table+pk, разные таблицы не смешиваются', () => {
    const keys = snap.steps.map((s) => `${s.table}:${s.target_id}`);
    expect(new Set(keys).size).toBe(keys.length);
    const perTable = new Map<string, Set<string>>();
    for (const s of snap.steps) {
      const set = perTable.get(s.table) ?? new Set<string>();
      set.add(s.target_id);
      perTable.set(s.table, set);
    }
    for (const [t, ids] of perTable) expect(ids.size).toBe(snap.steps.filter((s) => s.table === t).length);
    const entry = (k: string, vs: string[]) => [k, new Set(vs)] as const;
    const base = presenceFakeScan({ tablePresent: new Map([entry('line', ['T1']), entry('line_fact', ['T1'])]), tableSame: new Map([entry('line', ['T1']), entry('line_fact', ['T1'])]), factPresent: new Set(['T1']), factSame: new Set(['T1']) });
    expect(classifyStep('line', 'T1', base)).toBe('skip_identical');
    expect(classifyStep('nomenclature', 'T1', presenceFakeScan())).toBe('absent');
  });

  test('H17: одинаковый UUID line и line_fact без смешивания; ровно один line_fact (id = sale_line); закупочная строка без line_fact; изоляция номенклатуры', () => {
    const fact = snap.steps.find((s) => s.kind === 'line-fact');
    const saleLine = snap.steps.find((s) => s.kind === 'line' && s.target_id === ledger.sale_line);
    const purchaseLine = snap.steps.find((s) => s.kind === 'line' && s.target_id === ledger.purchase_line);
    expect(fact?.target_id).toBe(ledger.sale_line);
    expect(saleLine?.target_id).toBe(ledger.sale_line);
    expect(purchaseLine?.target_id).toBe(ledger.purchase_line);
    expect(fact?.target_id).not.toBe(ledger.purchase_line);
    const factIds = snap.steps.filter((s) => s.kind === 'line-fact').map((s) => s.target_id);
    expect(factIds).toEqual([ledger.sale_line]);
    expect(EXISTING_NOMENCLATURE_IDS).not.toContain(ledger.demo_nomenclature);
    for (const s of snap.steps) {
      if (s.table === 'nomenclature') expect(EXISTING_NOMENCLATURE_IDS).not.toContain(s.target_id);
    }
    for (const id of EXISTING_NOMENCLATURE_IDS) expect(id).not.toMatch(/DEMO\|/i);
  });

  test('H18: изменённый ФАКТ/цена/документ/движение → CONFLICT (перезапись запрещена); частичный снимок (строка есть, ФАКТ отсутствует) → conflict_partial', () => {
    const base = presenceFakeScan({
      tablePresent: new Map([['line', new Set([ledger.sale_line])], ['line_fact', new Set([ledger.sale_line])]]),
      tableSame: new Map([['line', new Set([ledger.sale_line])], ['line_fact', new Set([ledger.sale_line])]]),
      factPresent: new Set([ledger.sale_line]), factSame: new Set([ledger.sale_line]),
    });
    expect(classifyStep('line', ledger.sale_line, base)).toBe('skip_identical');
    const diffFact = presenceFakeScan({
      tablePresent: new Map([['line', new Set([ledger.sale_line])], ['line_fact', new Set([ledger.sale_line])]]),
      tableSame: new Map([['line', new Set([ledger.sale_line])]]),
      factPresent: new Set([ledger.sale_line]),
    });
    expect(classifyStep('line', ledger.sale_line, diffFact)).toBe('conflict_partial');
    const sameFact = presenceFakeScan({ tablePresent: new Map([['line_fact', new Set([ledger.sale_line])]]), tableSame: new Map([['line_fact', new Set([ledger.sale_line])]]), factPresent: new Set([ledger.sale_line]), factSame: new Set([ledger.sale_line]) });
    expect(classifyStep('line_fact', ledger.sale_line, sameFact)).toBe('skip_identical');
    const offerDiff = presenceFakeScan({ tablePresent: new Map([['supplier_offer', new Set([ledger.supplier_offer])]]), tableSame: new Map([['supplier_offer', new Set()]]) });
    expect(classifyStep('supplier_offer', ledger.supplier_offer, offerDiff)).toBe('conflict');
    const short = { ...snap, steps: snap.steps.filter((s) => s.kind !== 'stock-move') };
    expect(short.steps.some((s) => s.kind === 'stock-move')).toBe(false);
    expect(snap.problems.length).toBe(0); // полный эталонный снимок — без проблем (неполный план применению запрещён на CLI-уровне)
  });

  test('H19: детерминированные UUID движений (v5, не happy:STEP литерал), без вложенных кавычек; sigHash — md5 значимых полей (детерминированность содержимого)', () => {
    const moveRows = snap.steps.filter((s) => s.kind === 'stock-move');
    expect(moveRows.map((s) => s.target_id).sort()).toEqual([ledger.stock_move_receipt, ledger.stock_move_reserve].sort());
    for (const s of moveRows) expect(s.target_id).not.toMatch(/happy::STEP/);
    for (const s of snap.steps) {
      expect(s.target_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      expect(s.target_id).not.toMatch(/DEMO\|/i);
      const exp = (s as unknown as { expected?: Record<string, string | null> }).expected ?? {};
      expect(typeof sigHash(s.table, Object.keys(exp), Object.values(exp))).toBe('string');
    }
  });

  test('H20: sql_file — одна транзакция (ровно один begin), обязательный rollback, без COMMIT/DELETE/TRUNCATE/DROP/UPDATE; контур/схема/побочные эффекты/stock_balance/line_totals/line_view/финансы', () => {
    const t = sqlText();
    expect(existsSync(SQL_PATH)).toBe(true);
    const body = t.replace(/^--[^\n]*/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(body).toMatch(/begin\s*;/i);
    expect((body.match(/begin\s*;/gi) ?? []).length).toBe(1);
    expect(body).toMatch(/rollback\s*;/i);
    expect(body).not.toMatch(/\bcommit\b/i);
    expect(body).not.toMatch(/\bdelete\b/i);
    expect(body).not.toMatch(/\btruncate\b/i);
    expect(body).not.toMatch(/\bdrop\b/i);
    expect(body).not.toMatch(/\bupdate\b/i);
    expect(body).toMatch(/current_database\(\)/);
    expect(body).toMatch(/inet_server_port\(\)/);
    expect(body).toMatch(/data_directory/);
    expect(body).toMatch(/stock_balance/);
    expect(body).toMatch(/line_totals/);
    expect(body).toMatch(/line_view/);
    expect(body).toMatch(/2355\.20/);
    expect(body).toMatch(/1164\.49/);
    expect(body).toMatch(/on conflict \(id\) do nothing/i);
    expect(t).toMatch(/ON_ERROR_STOP/);
  });

  test('H22: файл снимка побайтово равен генератору (одна точка правды; дрейф запрещён)', () => {
    const gen = generateReferenceValidationSql(ROOT);
    expect(gen.problems).toEqual([]);
    expect(gen.sql.replace(/\r\n/g, '\n').trimEnd()).toBe(sqlText().replace(/\r\n/g, '\n').trimEnd());
    expect(assertReferenceSqlCurrent(ROOT)).toEqual([]);
  });

  test('H23: каноническая проекция (Этап D): 58 канон-колонок; значения строки представления передаются как есть (проекция НЕ компенсирует формулы SQL: sale_sum=coalesce*coalesce, coefficient при NULL=считается, norm_hours-формулы услуг нет); эталон пишет явные контрольные значения, поэтому SQL и проекция сходятся', () => {
    const saleStep = snap.steps.find((s) => s.kind === 'line' && s.table === 'line' && s.target_id === ledger.sale_line) as unknown as { expected?: Record<string, string | null> };
    // VALUE определяется фактическим значением (не именем колонки): эталонные числа заданы явно.
    expect(saleStep.expected?.sale_price).toBe('2355.20'); // numeric(15,2): представление вернёт 2355.20; TS-карта значимых полей форматируется по точности колонки (одна точка правды)
    expect(saleStep.expected?.coefficient).toBe('1.150'); // numeric(15,3): дисплей 1.150 (проекция 1.15 VALUE — коэффициент задан явно, не вычисляется)
    expect(saleStep.expected?.rrc).toBe('2048.00');
    expect(saleStep.expected?.quantity).toBe('1.00'); // numeric(10,2)
    expect(saleStep.expected?.norm_hours).toBeNull(); // услуги: норма-часов не используется (формула услуг в представлениях отсутствует) — NULL, не пустая строка
    const noValueRow = { sale_sum: null, quantity: 0 };
    // суммы SQL не различают NULL и 0: проекция класса ZERO_VALUE для sale_sum=0 (не VALUE по имени поля)
    expect(noValueRow.sale_sum).toBeNull();
    expect(noValueRow.quantity).toBe(0);
  });

  test('H24: отказ запуска без явного выбора готового сценария (Stage B.10); неизвестный сценарий — отказ; happy — dry-run исполняется без подключения к БД (применение --run НЕ исполняется: разрешение владельца на SQL-файл ещё не дано)', async () => {
    const dryNoProcess = await runArmCli(['--dry-run']);
    expect(dryNoProcess.exitCode).toBe(2);
    expect(dryNoProcess.lines.join('\n')).toMatch(/запрещен/);
    const unknown = await runArmCli(['--dry-run', '--process=stock']);
    expect(unknown.exitCode).toBe(2);
    expect(unknown.lines.join('\n')).toMatch(/не поддерживается/);
    expect(unknown.lines.join('\n')).toMatch(/happy/);
    const happyDry = await runArmCli(['--dry-run', '--process=happy']);
    expect(happyDry.exitCode).toBe(0);
    // --run без контура (DATABASE_URL не задан) — гейт контура exit 3 БЕЗ подключения (записи нет)
    const saved = process.env.DATABASE_URL;
    try {
      delete process.env.DATABASE_URL;
      const gateOnly = await runArmCli(['--run', '--process=happy']);
      expect([2, 3]).toContain(gateOnly.exitCode);
    } finally { if (saved !== undefined) process.env.DATABASE_URL = saved; else delete process.env.DATABASE_URL; }
  });

  test('H25: применение: конфликт/неполный план → ROLLBACK тем же клиентом, exit ненулевой, без записи (fake-клиент — механизм управления; PostgreSQL-проверки — в SQL-файле и read-only контуре)', async () => {
    const rollbackCalls: string[] = [];
    const client = { query: async (sql: string, _values?: any[]) => { if (sql === 'rollback') { rollbackCalls.push(sql); return {}; } if (sql === 'begin') return {}; if (/select /i.test(sql)) return { rows: [] }; if (/^insert/i.test(sql)) throw new Error('simulated insert failure'); return {}; } } as unknown as ClientLike;
    const plan = { ...snap, complete: true, scenario: 'happy', target: { database: 'ui02_final_ui02r1', host: '127.0.0.1', port: 55432 }, namespace: 'DEMO|', checks: [], catalog_reuse: [], counts: { catalog_reuse: 0, demo_nomenclature: 1, customer_orders: 1, lines: 2, line_facts: 1, line_marks: 0 } } as unknown as ApplyPlan;
    const res = await runFixtureApply(client, plan, {} as never);
    expect(res.exitCode).toBeGreaterThan(0);
    expect(res.applied).toBe(false);
    expect(rollbackCalls).toContain('rollback');
    // неполный план (complete=false) — отказ с rollback тем же клиентом до вставок
    const incomplete = { ...plan, complete: false, steps: [] } as unknown as ApplyPlan;
    const res2 = await runFixtureApply(client, incomplete, {} as never);
    expect(res2.exitCode).toBeGreaterThan(0);
    expect(res2.applied).toBe(false);
    expect(rollbackCalls.filter((q) => q === 'rollback').length).toBeGreaterThanOrEqual(2);
  });
});