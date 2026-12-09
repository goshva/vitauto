import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stockLedger, validateStockInvariants, happyCanonMatrix, canonReason, buildHappySteps, happyRecordsFrom, HAPPY } from '../../db/seed-arm/happy.ts';
import type { PresenceScan } from '../../db/seed-arm/types.ts';
import { classifyLineStep } from '../../db/seed-arm/apply.ts';
import { runArmCli } from '../../db/seed-arm.ts';
import { loadRegistryFromDisk } from '../../db/seed-arm/registry.ts';

const ROOT = process.cwd().endsWith('vitauto') ? process.cwd() : resolve(process.cwd(), 'vitauto');
const NODES_SQL = resolve(ROOT, 'db/seed/nodes.sql');
const nodesText = () => readFileSync(NODES_SQL, 'utf8');

describe('R7.2-C1 happy процесс (чистые проверки + dry-run)', () => {
  test('H01: покрытие 17 шагов в реестре и плане', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const seen = new Set(happy.map((r) => r.step_id));
    for (let i = 1; i <= 17; i++) expect(seen.has(`${HAPPY}::STEP-${String(i).padStart(3,'0')}`)).toBe(true);
    const res = buildHappySteps(nodesText(), happy);
    expect(res.problems.filter((p) => /шаг|неполный/.test(p))).toEqual([]);
    expect(res.ledger.steps).toBe(17); expect(res.ledger.source_rows).toBe(18); expect(res.ledger.documents).toBe(6); expect(res.ledger.stock_movements).toBe(4);
  });

  test('H02: 18 исходных строк, оба узла шага 17 (M15,K7) — 11 дополнительными не падаем', () => {
    const { happy } = happyRecordsFrom(ROOT);
    expect(happy.length).toBe(18);
    const s17 = happy.filter((r) => r.step_id === 'happy::STEP-017');
    expect(s17.length).toBe(2); expect(new Set(s17.map((r) => r.node_id)).size).toBe(2);
  });

  test('H03: ссылочная целостность: изолированная номенклатура сценария; заказы-родители есть в плане', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const res = buildHappySteps(nodesText(), happy);
    expect(res.problems).toEqual([]);
    const demoNom = res.steps.find((s) => s.kind === 'demo-nomenclature')!;
    const lineSteps = res.steps.filter((s) => s.kind === 'line');
    expect(lineSteps.every((s) => (s as any).expected_nomenclature_id === demoNom.target_id)).toBe(true);
    const orderTargets = new Set(res.steps.filter((s) => s.kind === 'customer-order').map((s) => s.target_id));
    for (const s of lineSteps) expect(orderTargets.has((s as any).expected_customer_order_id)).toBe(true);
  });

  test('H04: складские инварианты из движений (12/1/11; без отрицательных; отгрузка после поступления)', () => {
    const ledger = stockLedger();
    expect(ledger.filter((l) => l.kind === 'receipt').length).toBe(1);
    expect(validateStockInvariants(ledger)).toEqual([]);
    const last9 = ledger.filter((l) => l.step <= 9).pop()!;
    expect(last9.on_hand_after).toBe(12); expect(last9.reserved_after).toBe(1); expect(last9.available_after).toBe(11);
    const acc = { on_hand: 0, reserved: 0 };
    for (const l of ledger) {
      if (l.kind === 'receipt') acc.on_hand += l.qty; else if (l.kind === 'expense' || l.kind === 'write_off') acc.on_hand -= l.qty; else if (l.kind === 'reserve') acc.reserved += l.qty;
      expect(acc.on_hand >= 0 && acc.reserved >= 0).toBe(true);
    }
  });

  test('H05: финансовые контрольные значения (2048.00 × 1.15 = 2355.20; qty 1 → 2355.20)', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const fin = buildHappySteps(nodesText(), happy).steps.find((s) => s.kind === 'financial-ref')!;
    expect(fin.expected_rrc).toBe("'2048.00'"); expect(fin.expected_coefficient).toBe("'1.15'");
    expect(fin.expected_sale_price).toBe("'2355.20'"); expect(fin.expected_sale_sum).toBe("'2355.20'");
    expect(2048.00 * 1.15).toBeCloseTo(2355.20, 6); expect(1 * 2355.20).toBeCloseTo(2355.20, 6);
  });

  test('H06: детерминированность (побайтово одинаковый SQL план)', () => {
    const { happy } = happyRecordsFrom(ROOT);
    const a = buildHappySteps(nodesText(), happy);
    const b = buildHappySteps(nodesText(), happy);
    const ser = (plan: typeof a) => plan.steps.map((s) => `${s.order}:${s.kind}:${s.target_id}:${s.sql_text}`).join('\n');
    expect(ser(a)).toBe(ser(b)); expect(a.problems).toEqual(b.problems);
  });

  test('H07: конфликт изменённой записи (повторное наполнение не перезаписывает — классификация)', () => {
    const fake: PresenceScan = { linePresent: new Set(['T1']), lineSame: new Set(), orderPresent: new Set(), factPresent: new Set(), markPresent: new Set(), nomenclaturePresent: new Set(), nomenclatureSame: new Set(), orderSame: new Set(), factSame: new Set(), skipIdentical: new Set(), conflicts: new Set(), conflictPartial: new Set() };
    expect(classifyLineStep({ target_line_id: 'T1', target_fact_id: 'F1' }, fake)).toBe('conflict');
  });

  test('H08: неполный план → проблемы (применение запрещено); полный план happy: dry-run ok, матрица 18×58, причины без NOT_APPLICABLE', async () => {
    const { happy } = happyRecordsFrom(ROOT);
    const truncated = happy.filter((r) => r.step_id !== 'happy::STEP-005' && r.step_id !== 'happy::STEP-012');
    const res = buildHappySteps(nodesText(), truncated);
    expect(res.problems.some((p) => /шаг|неполный/.test(p))).toBe(true);
    const cli = await runArmCli(['--process=happy']);
    expect(cli.exitCode).toBe(0);
    expect(cli.lines.join('\n')).toContain('17 шагов');
    const m = happyCanonMatrix(loadRegistryFromDisk(ROOT).records);
    expect(m.columns).toBe(58); expect(m.rows).toBe(18); expect(m.positions).toBe(1044); expect(m.filled).toBeGreaterThan(0);
    for (const reason of Object.keys(m.byReason)) { expect(reason.length).toBeGreaterThan(0); expect(reason).not.toMatch(/NOT_APPLICABLE/); }
    const everyReason: boolean = happy.every((r) => { const st = Number(r.step_id.split('STEP-')[1]); return Array(m.columns).fill(0).every(() => typeof canonReason('nomenclature', st) === 'string' && canonReason('nomenclature', st).length > 0); });
    expect(everyReason).toBe(true);
  });
});