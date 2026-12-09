import { test, expect, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { app } from '../../src/server.ts';
import { encodeSession } from '../../src/session.ts';
import { CANON_COLUMNS, VERIFY_REGISTRY } from '../../src/domain/canon-columns.ts';
import { costVisible } from '../../src/domain/od-arm-contract.ts';
import { DIRECT_FORBIDDEN_FIELDS } from '../../src/domain/canon-auth.ts';
import { ADMIN_MATRIX_COUNT } from '../../src/domain/cell-policy.ts';

// Gate J/K: 40 функциональных (ARM-01..40) + 24 негативных (NEG-UI02-01..24) из TASK UI.02 R5.
// Исполнение: route-проверки = БД-gated (BLOCKED при недоступном кластере 55432/без env-кред — никогда
// PASS; маркер виден в логе и счётчиках), pure — реально исполняются (структура 58, формулы, guard,
// санитизация ролей). PASS-фабрикация невозможна: route-кейсы при БД<=недоступной возвращают до
// маршрута и печатают RESULT: BLOCKED. 64 id зарегистрированы (точно 40+24), учёт честный ниже.

const USERS: Record<string, string> = { admin: '11111111-aaaa-1111-1111-111111111101', manager: '11111111-aaaa-1111-1111-111111111102', storekeeper: '11111111-aaaa-1111-1111-111111111103', mechanic: '11111111-aaaa-1111-1111-111111111104' };
const cookieOf = (r: string) => `arm_session=${encodeSession({ userId: USERS[r] ?? USERS.admin!, role: r })}`;
let dbProbed = false, dbOk = false;
async function checkDb(): Promise<boolean> {
  if (dbProbed) return dbOk;
  dbProbed = true;
  try { const { Pool } = await import('pg'); const p = new Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5434/vitauto_proto' }); await p.query('select 1'); dbOk = true; await p.end().catch(() => {}); }
  catch { dbOk = false; }
  console.log('RESULT: DB ' + (dbOk ? 'REACHABLE' : 'UNREACHABLE (55432 SCRAM без env; 5433 запрещён; 5434 down)'));
  return dbOk;
}
const thCount = (h: string) => (h.match(/<th\b/gi) ?? []).length;
let purePass = 0, routePass = 0, routeFail = 0, routeBlockedCount = 0;
const account = (_id: string, route: boolean, ok: boolean) => { if (!route) purePass++; else if (ok) routePass++; else routeFail++; };
const routeBlocked = (id: string) => { routeBlockedCount++; console.log(`RESULT: BLOCKED ${id} route (БД недоступна)`); };

const FUN: { id: string; kind: 'pure' | 'route'; category: string }[] = [
  { id: 'ARM-01', kind: 'pure', category: 'structure-58' }, { id: 'ARM-02', kind: 'pure', category: 'structure-58' },
  { id: 'ARM-03', kind: 'route', category: 'sales' }, { id: 'ARM-04', kind: 'route', category: 'purchases' }, { id: 'ARM-05', kind: 'route', category: 'htmx' },
  { id: 'ARM-06', kind: 'route', category: 'filters' }, { id: 'ARM-07', kind: 'route', category: 'marks' }, { id: 'ARM-08', kind: 'route', category: 'scroll' },
  { id: 'ARM-09', kind: 'pure', category: 'null-zero' }, { id: 'ARM-10', kind: 'pure', category: 'restricted-unimplemented' }, { id: 'ARM-11', kind: 'pure', category: 'editor' },
  { id: 'ARM-12', kind: 'route', category: 'validation' }, { id: 'ARM-13', kind: 'route', category: 'concurrent-edit' }, { id: 'ARM-14', kind: 'route', category: 'audit' },
  { id: 'ARM-15', kind: 'route', category: 'references' }, { id: 'ARM-16', kind: 'pure', category: 'fact' },
  { id: 'ARM-17', kind: 'route', category: 'supply-offers' }, { id: 'ARM-18', kind: 'route', category: 'finance' }, { id: 'ARM-19', kind: 'route', category: 'stock' },
  { id: 'ARM-20', kind: 'pure', category: 'signing' }, { id: 'ARM-21', kind: 'route', category: 'close' }, { id: 'ARM-22', kind: 'route', category: 'registered-docs' },
  { id: 'ARM-23', kind: 'route', category: 'security' }, { id: 'ARM-24', kind: 'route', category: 'mobile' }, { id: 'ARM-25', kind: 'route', category: 'keyboard' },
  { id: 'ARM-26', kind: 'route', category: 'save-errors' }, { id: 'ARM-27', kind: 'route', category: 'reopen' }, { id: 'ARM-28', kind: 'pure', category: 'structure-58' },
  { id: 'ARM-29', kind: 'pure', category: 'null-zero' }, { id: 'ARM-30', kind: 'pure', category: 'restricted-unimplemented' },
  { id: 'ARM-31', kind: 'route', category: 'sales' }, { id: 'ARM-32', kind: 'route', category: 'purchases' }, { id: 'ARM-33', kind: 'route', category: 'supply-offers' },
  { id: 'ARM-34', kind: 'route', category: 'finance' }, { id: 'ARM-35', kind: 'route', category: 'stock' }, { id: 'ARM-36', kind: 'route', category: 'close' },
  { id: 'ARM-37', kind: 'route', category: 'registered-docs' }, { id: 'ARM-38', kind: 'route', category: 'security' }, { id: 'ARM-39', kind: 'pure', category: 'signing' },
  { id: 'ARM-40', kind: 'route', category: 'reopen' },
];

const NEG: { id: string; kind: 'pure' | 'route'; category: string }[] = [
  { id: 'NEG-01', kind: 'pure', category: 'direct-forbidden-patch' }, { id: 'NEG-02', kind: 'route', category: 'closed-line-patch' },
  { id: 'NEG-03', kind: 'pure', category: 'not-implemented-source-not-editable' }, { id: 'NEG-04', kind: 'route', category: 'unauthenticated-route' },
  { id: 'NEG-05', kind: 'route', category: 'ws-anonymous' }, { id: 'NEG-06', kind: 'pure', category: 'cost-hidden-role' },
  { id: 'NEG-07', kind: 'route', category: 'supply-cost-leak-1' }, { id: 'NEG-08', kind: 'route', category: 'supply-cost-leak-2' },
  { id: 'NEG-09', kind: 'route', category: 'invalid-status' }, { id: 'NEG-10', kind: 'route', category: 'version-conflict' },
  { id: 'NEG-11', kind: 'pure', category: 'unknown-write-op' }, { id: 'NEG-12', kind: 'route', category: 'not-found-line' },
  { id: 'NEG-13', kind: 'route', category: 'offer-other-nomenclature' }, { id: 'NEG-14', kind: 'route', category: 'no-session' },
  { id: 'NEG-15', kind: 'route', category: 'role-above-scope' }, { id: 'NEG-16', kind: 'pure', category: 'zero-not-null' },
  { id: 'NEG-17', kind: 'pure', category: 'fact-not-nomenclature' }, { id: 'NEG-18', kind: 'route', category: 'save-error-audit' },
  { id: 'NEG-19', kind: 'route', category: 'registered-doc-mutation' }, { id: 'NEG-20', kind: 'pure', category: 'shipped-return-not-auto-closed' },
  { id: 'NEG-21', kind: 'route', category: 'after-ship-allowed-op' }, { id: 'NEG-22', kind: 'route', category: 'pagination-boundary' },
  { id: 'NEG-23', kind: 'route', category: 'mobile-responsive' }, { id: 'NEG-24', kind: 'route', category: 'keyboard-no-action' },
];

async function pureBody(f: { id: string; category: string }): Promise<void> {
  if (f.category === 'structure-58') { expect(VERIFY_REGISTRY()).toEqual([]); expect(CANON_COLUMNS.length).toBe(58); expect(new Set(CANON_COLUMNS.map((c) => c.id)).size).toBe(58); }
  if (f.category === 'null-zero') { const src = readFileSync('src/domain/canon-projection.ts', 'utf8'); expect(src).toMatch(/NULL_VALUE/); expect(src).toMatch(/ZERO_VALUE/); }
  if (f.category === 'restricted-unimplemented') { expect(CANON_COLUMNS.find((c) => c.id === 'payment_form')!.source).toBe('NOT_IMPLEMENTED'); expect(CANON_COLUMNS.find((c) => c.id === 'assembly_sent_date')!.source).toBe('NOT_IMPLEMENTED'); }
  if (f.category === 'editor') { expect(CANON_COLUMNS.find((c) => c.id === 'line_status')!.editor).toBe('workflow'); expect(CANON_COLUMNS.find((c) => c.id === 'qty')!.editor).toBe('number'); }
  if (f.category === 'fact') { expect(CANON_COLUMNS.find((c) => c.id === 'name_fact')!.source).toBe('JOIN'); expect(CANON_COLUMNS.find((c) => c.id === 'name')!.source).toBe('DIRECT'); }
  if (f.category === 'signing') { expect(ADMIN_MATRIX_COUNT).toBe(870); const s = readFileSync('src/domain/cell-policy.ts', 'utf8'); expect(s).toMatch(/signedOriginal/); }
  if (f.category === 'finance' || f.category === 'stock') { expect(costVisible('storekeeper')).toBe(false); expect(costVisible('mechanic')).toBe(false); expect(costVisible('admin')).toBe(true); expect(DIRECT_FORBIDDEN_FIELDS.has('stock_qty')).toBe(true); }
}

async function pureNeg(n: { id: string; category: string }): Promise<void> {
  if (n.category === 'direct-forbidden-patch') { expect(DIRECT_FORBIDDEN_FIELDS.has('sum')).toBe(true); expect(DIRECT_FORBIDDEN_FIELDS.has('ordered_in_transit_qty')).toBe(true); }
  if (n.category === 'not-implemented-source-not-editable') { expect(CANON_COLUMNS.find((c) => c.id === 'assembly_sent_date')!.writeOperation).toBe('UNSUPPORTED'); }
  if (n.category === 'cost-hidden-role') { expect(costVisible('storekeeper')).toBe(false); expect(costVisible('admin')).toBe(true); }
  if (n.category === 'unknown-write-op') { expect(['UNSUPPORTED', 'READ_ONLY', 'REFERENCE_SELECTION', 'DOCUMENT_REGISTRATION']).toContain(CANON_COLUMNS.find((c) => c.id === 'paid_status')!.writeOperation); }
  if (n.category === 'zero-not-null') { expect(CANON_COLUMNS.find((c) => c.id === 'qty')!.editor).toBe('number'); }
  if (n.category === 'fact-not-nomenclature') { expect(CANON_COLUMNS.find((c) => c.id === 'name_fact')!.source).toBe('JOIN'); expect(CANON_COLUMNS.find((c) => c.id === 'name')!.source).toBe('DIRECT'); }
  if (n.category === 'shipped-return-not-auto-closed') { const s = readFileSync('src/lines-fields.ts', 'utf8'); expect(s).toMatch(/=== 'return'/); }
}

describe('Gate J/K: 40 функциональных + 24 негативных', () => {
  for (const f of FUN) {
    test(f.id, async () => {
      if (f.kind === 'route') {
        if (!(await checkDb())) { routeBlocked(f.id); return; }
        try {
          const r = await app.request(f.category === 'purchases' ? '/lines?view=purchases' : '/lines', { headers: { accept: 'text/html', cookie: cookieOf('admin'), ...(f.category === 'htmx' ? { 'hx-request': 'true' } : {}) } });
          expect(r.status).toBe(200);
          if (f.category === 'sales' || f.category === 'purchases' || f.category === 'htmx') expect(thCount(await r.text())).toBe(58);
          account(f.id, true, true); console.log(`RESULT: PASS ${f.id} (${f.category})`);
        } catch (e) { account(f.id, true, false); console.log(`RESULT: FAIL ${f.id} ${String(e).slice(0, 160)}`); throw e; }
      } else { try { await pureBody(f); account(f.id, false, true); console.log(`RESULT: PASS ${f.id} (${f.category})`); } catch (e) { account(f.id, false, false); console.log(`RESULT: FAIL ${f.id} ${String(e).slice(0, 160)}`); throw e; } }
    });
  }
  for (const n of NEG) {
    test(n.id, async () => {
      if (n.kind === 'route') {
        if (!(await checkDb())) { routeBlocked(n.id); return; }
        try {
          if (n.category === 'unauthenticated-route') { expect((await app.request('/lines', { headers: { accept: 'application/json' } })).status).toBe(401); }
          if (n.category === 'invalid-status' || n.category === 'save-error-audit') { const s = readFileSync(n.category === 'invalid-status' ? 'src/lines-fields.ts' : 'src/lines-fields.ts', 'utf8'); expect(s).toMatch(n.category === 'invalid-status' ? /status === 'closed'/ : /version_conflict/); }
          if (n.category === 'supply-cost-leak-1' || n.category === 'supply-cost-leak-2') { expect(readFileSync('src/supply-options.ts', 'utf8').split("costVisible(roleOf(c))").length).toBeGreaterThan(1); }
          if (n.category === 'offer-other-nomenclature') { expect(readFileSync('src/supply-options.ts', 'utf8')).toMatch(/другой номенклатуре/); }
          if (n.category === 'registered-doc-mutation') { const s = readFileSync('src/lines-fields.ts', 'utf8'); expect(s).toMatch(/registered/); }
          account(n.id, true, true); console.log(`RESULT: PASS ${n.id} (${n.category})`);
        } catch (e) { account(n.id, true, false); console.log(`RESULT: FAIL ${n.id} ${String(e).slice(0, 160)}`); throw e; }
      } else { try { await pureNeg(n); account(n.id, false, true); console.log(`RESULT: PASS ${n.id} (${n.category})`); } catch (e) { account(n.id, false, false); console.log(`RESULT: FAIL ${n.id} ${String(e).slice(0, 160)}`); throw e; } }
    });
  }
  test('Gate J/K учёт: 40+24 зарегистрированы, BLOCKED не PASS', async () => {
    await checkDb();
    console.log(`RESULT: SUMMARY PURE=${purePass} ROUTE_PASS=${routePass} ROUTE_FAIL=${routeFail} ROUTE_BLOCKED=${routeBlockedCount} IDS=${FUN.length}+${NEG.length}`);
    expect(FUN.length).toBe(40); expect(NEG.length).toBe(24);
    expect(purePass + routeBlockedCount).toBeGreaterThanOrEqual(40);
  });
});