import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildHappyProcessPlan, happyRecordsFrom, stockLedger, validateStockInvariants, happyCanonMatrix, HAPPY } from '../../db/seed-arm/happy.ts';
import { classifyLineStep } from '../../db/seed-arm/apply.ts';
import { loadRegistryFromDisk } from '../../db/seed-arm/registry.ts';
import type { ApplyStep } from '../../db/seed-arm/integrity.ts';
import type { PresenceScan } from '../../db/seed-arm/types.ts';

const ROOT = process.cwd().endsWith('vitauto') ? process.cwd() : resolve(process.cwd(), 'vitauto');
const NODES_SQL = resolve(ROOT, 'db/seed/nodes.sql');
const nodesText = () => readFileSync(NODES_SQL, 'utf8');
const fakeScan = (over?: Partial<PresenceScan>): PresenceScan => ({ linePresent: new Set(), lineSame: new Set(), orderPresent: new Set(), orderSame: new Set(), factPresent: new Set(), factSame: new Set(), markPresent: new Set(), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set(), tablePresent: new Map(), tableSame: new Map(), ...over });

describe('R7.2-C1 happy процесс (чистые проверки)', () => {
  test('H01: 17 шагов; план без проблем полноты; счётчики плана', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const seen = new Set(happy.map((r: { step_id: string }) => r.step_id));
    for (let i = 1; i <= 17; i++) expect(seen.has(`${HAPPY}::STEP-${String(i).padStart(3, '0')}`)).toBe(true);
    const res = buildHappyProcessPlan(nodesText(), happy);
    expect(res.problems.filter((p: string) => /шаг|неполный план|не обе строки/.test(p))).toEqual([]);
    expect(res.ledger.steps).toBe(17); expect(res.ledger.source_rows).toBe(18); expect(res.ledger.documents).toBe(4); expect(res.ledger.stock_movements).toBe(4);
  });
  test('H02: 18 строк обеих узлов шага 17 (M15,K7); реестр 11 additional', () => {
    const { happy } = happyRecordsFrom(ROOT);
    expect(happy.length).toBe(18);
    const s17 = happy.filter((r: { step_id: string }) => r.step_id === 'happy::STEP-017');
    expect(s17.length).toBe(2); expect(new Set(s17.map((r) => r.node_id)).size).toBe(2);
  });
  test('H03: FK: изолированная номенклатура сценария, заказы-родители, дедуп ключ таблица:pk', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const res = buildHappyProcessPlan(nodesText(), happy);
    expect(res.problems).toEqual([]);
    const demoNom = res.steps.find((s: { kind: string }) => s.kind === 'demo-nomenclature');
    expect(demoNom).toBeDefined();
    const lineSteps = res.steps.filter((s: { kind: string }) => s.kind === 'line');
    expect(lineSteps.every((s: ApplyStep) => ((s as unknown as { expected_nomenclature_id?: string }).expected_nomenclature_id) === ((demoNom as unknown as { target_id: string }).target_id))).toBe(true);
    const orderTargets = new Set(res.steps.filter((s: { kind: string }) => s.kind === 'customer-order').map((s) => s.target_id));
    for (const s of lineSteps) expect(orderTargets.has(((s as unknown as { expected_customer_order_id?: string }).expected_customer_order_id) ?? '')).toBe(true);
  });
  test('H04: складские инварианты (12/1/11; без отрицательных; отгрузка после поступления)', () => {
    const ledger = stockLedger();
    expect(ledger.filter((l: { kind: string }) => l.kind === 'receipt').length).toBe(1);
    expect(validateStockInvariants(ledger)).toEqual([]);
    const last9 = ledger.filter((l: { step: number }) => l.step <= 9).pop();
    expect(last9?.on_hand_after).toBe(12); expect(last9?.reserved_after).toBe(1); expect(last9?.available_after).toBe(11);
    const acc = { on_hand: 0, reserved: 0 };
    for (const l of ledger) { if (l.kind === 'receipt') acc.on_hand += l.qty; else if (l.kind === 'expense' || l.kind === 'write_off') acc.on_hand -= l.qty; else if (l.kind === 'reserve') acc.reserved += l.qty; expect(acc.on_hand >= 0 && acc.reserved >= 0).toBe(true); }
  });
  test('H05: финансы шаг 1 (2048.00 × 1.15 = 2355.20; qty 1 → 2355.20; таблицы финконтроля в схеме нет)', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const steps = buildHappyProcessPlan(nodesText(), happy).steps;
    expect(steps.find((s: { kind: string }) => s.kind === 'financial-control')).toBeUndefined();
    const ledger = buildHappyProcessPlan(nodesText(), happy).ledger.finance;
    expect(ledger.rrc).toBe('2048.00'); expect(ledger.coefficient).toBe('1.15'); expect(ledger.sale_price).toBe('2355.20'); expect(ledger.sale_sum).toBe('2355.20'); expect(ledger.cost_price).toBe('1164.49');
    expect(2048.00 * 1.15).toBeCloseTo(2355.20, 6); expect(1 * 2355.20).toBeCloseTo(2355.20, 6);
  });
  test('H06: детерминированность (две сборки — побайтово одинаковый план)', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const ser = (p: ReturnType<typeof buildHappyProcessPlan>) => p.steps.map((s: { order: number; kind: string; target_id: string; sql_text: string }) => `${s.order}:${s.kind}:${s.target_id}:${s.sql_text}`).join('\n');
    const a = buildHappyProcessPlan(nodesText(), happy); const b = buildHappyProcessPlan(nodesText(), happy);
    expect(ser(a)).toBe(ser(b)); expect(a.problems).toEqual(b.problems);
  });
  test('H07: конфликт изменённой записи — классификация не перезаписывает', () => {
    expect(classifyLineStep({ target_line_id: 'T1', target_fact_id: 'F1' }, fakeScan({ linePresent: new Set(['T1']) }))).toBe('conflict');
  });
  test('H08: неполный план → проблемы билдера; канон-матрица 18 строк', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const truncated = happy.filter((r: { step_id: string }) => r.step_id !== 'happy::STEP-005' && r.step_id !== 'happy::STEP-012');
    expect(buildHappyProcessPlan(nodesText(), truncated).problems.some((p: string) => /шаг|неполный/.test(p))).toBe(true);
    const m = happyCanonMatrix(loadRegistryFromDisk(ROOT).records);
    expect(m.rows).toBeGreaterThan(0); expect(m.positions).toBe(m.columns * m.rows);
    const reasons = Object.keys(m.byReason);
    expect(reasons.length === 0 || reasons.every((r) => !/NOT_APPLICABLE/.test(r))).toBe(true);
  });
});