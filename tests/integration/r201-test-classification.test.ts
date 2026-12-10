// R2-01 — матрица классификации результатов (T01–T14), этап A/шаг 5 задания.
//
// Это тесты МЕХАНИЗМА проверки (задание §3 «Разрешено»): не src/, не миграции, не канон.
// Живые ветви (требуют достижимой тестовой БД по контракту MAINTENANCE_DATABASE_URL/DATABASE_URL,
// без жёстко заданных кредов) помечаются test.todo + BLOCKED_ENV, когда контур недоступен:
// раннер не видит PASS, машинный gate-файл фиксирует BLOCKED_ENV отдельно.
//
// Сохраняемые цели (G01–G09) соответствуют PASS-строкам этой матрицы; сверка раннер↔отчёт —
// в scripts/r201-gate.ts (T14 на уровне отчёта, здесь — механизм классификации).

import { afterAll, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import {
  type GateRecord,
  type TestVerdict,
  blockedEnvMarker,
  classifyLegacyReturn,
  gateExitCode,
  mapRunnerStatus,
  preflightDb,
  resolveTestDbUrl,
  writeClassification,
  withDbClassified,
} from '../helpers/test-integrity.ts';

const R1_CANDIDATES = readdirSync(import.meta.dir).filter((f: string) => /r1-.*isolation.*\.test\.ts$/.test(f));
const R1_FILE = join(import.meta.dir, R1_CANDIDATES[0] ?? 'r1-selection-isolation.test.ts');
const R1_TEXT = readFileSync(R1_FILE, 'utf8');
const BASE_SHA = process.env.BASE_SHA ?? 'unknown';

const LIVE_URL = process.env.R201_LIVE_DB_URL ?? resolveTestDbUrl();
const LIVE = await preflightDb(LIVE_URL);

const RECORDS: GateRecord[] = [];
const MANDATORY = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14'];

function rec(id: string, expected: string, actual: string, status: TestVerdict, evidence = ''): void {
  RECORDS.push({ scenarioId: id, command: `bun test tests/integration/r201-test-classification.test.ts`, expected, actual, exitCode: null, status, evidence });
}

/** Живой сценарий (нужна БД) либо честный BLOCKED_ENV todo — раннер никогда не видит тихий PASS. */
function liveOrTodo(name: string, id: string, expected: string, fn: () => Promise<void>): void {
  if (LIVE.ok) {
    test(name, async () => {
      try {
        await fn();
        rec(id, expected, 'live-run', 'PASS', `live-контур: ${LIVE.urlRedacted ?? ''}`);
      } catch (e) {
        const firstLine = (String(e ?? '')).split('\n')[0] ?? '';
        rec(id, expected, firstLine.slice(0, 300), 'FAIL', `live-контур: ${LIVE.urlRedacted ?? ''}`);
        throw e;
      }
    });
  } else {
    test.todo(`${name} — BLOCKED_ENV: живой контур недоступен (${LIVE.reason ?? 'preflight'})`);
    rec(id, expected, blockedEnvMarker(LIVE.reason ?? 'preflight'), 'BLOCKED_ENV', `недоступно: ${LIVE.urlRedacted}`);
  }
}

// ── T01: PostgreSQL недоступен → BLOCKED_ENV, не PASS ────────────────────────────────
test('T01: недоступный адрес классифицируется preflight как DB_UNREACHABLE (не PASS)', async () => {
  const closed = 'postgres://postgres:postgres@127.0.0.1:5439/vitauto_proto';
  const r = await preflightDb(closed);
  expect(r.ok).toBe(false);
  expect(r.reason ?? '').toContain('DB_UNREACHABLE');
  expect(classifyLegacyReturn('BLOCKED')).toBe('BLOCKED_ENV');
  expect(mapRunnerStatus('skip', true)).toBe('BLOCKED_ENV');
  expect(mapRunnerStatus('skip', false)).toBe('NOT_RUN'); // skip по умолчанию — не PASS
  rec('T01', 'BLOCKED_ENV для недоступной среды', r.reason ?? '', r.ok ? 'FAIL' : 'PASS', `preflight ${closed}`);
});

// ── T02: ошибочный SQL НЕ маскируется как BLOCKED при доступной среде ───────────────
liveOrTodo('T02: SQL-ошибка (деление на ноль) пробрасывается → FAIL', 'T02', 'FAIL (SQL не BLOCKED)', async () => {
  let thrown: unknown = null;
  try {
    await withDbClassified(async (c: Client) => { await c.query('select 1/0'); return 'never'; }, LIVE_URL);
  } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T03: нарушение ограничения БД пробрасывается → FAIL ─────────────────────────────
liveOrTodo('T03: имитация нарушения FK пробрасывается → FAIL (не BLOCKED)', 'T03', 'FAIL (ограничение не BLOCKED)', async () => {
  let thrown: unknown = null;
  try {
    await withDbClassified(async () => { throw new Error('violates foreign key constraint "fk_line_selection"'); }, LIVE_URL);
  } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T04: проверяемая функция выбрасывает исключение → FAIL ──────────────────────────
liveOrTodo('T04: исключение поведения пробрасывается → FAIL (не BLOCKED)', 'T04', 'FAIL (исключение не BLOCKED)', async () => {
  let thrown: unknown = null;
  try { await withDbClassified(async () => { throw new Error('проверяемое поведение упало'); }, LIVE_URL); } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T05: assertion внутри поведения не перехватывается → FAIL ───────────────────────
liveOrTodo('T05: невыполненная assertion пробрасывается → FAIL (не BLOCKED)', 'T05', 'FAIL (assertion не BLOCKED)', async () => {
  let thrown: unknown = null;
  try { await withDbClassified(async () => { expect(2).toBe(3); return 'no-assert-checked'; }, LIVE_URL); } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T06: заглушечный вызов операции заменён реальным сценарием ──────────────────────
test('T06: заглушка R1 (no-db-route-run / тихий return BLOCKED) отсутствует, реальный маршрут присутствует', () => {
  const stubMarkers = ['no-db-route-run', "return 'BLOCKED'", "if (r === 'BLOCKED')"];
  const found = stubMarkers.filter((m) => R1_TEXT.includes(m));
  expect(found).toEqual([]); // ни один маркер заглушки не остался в исходнике r1
  expect(R1_TEXT).toContain('/ui/lines/transition'); // реальный маршрут, а не строка-заглушка
  expect(R1_TEXT).toContain('preflightDb'); // проверка среды отделена от поведения
  rec('T06', 'заглушка заменена реальным сценарием маршрута', 'static scan r1 file', 'PASS', R1_FILE);
});

// ── T07: успешно выполненная операция действительно даёт PASS ────────────────────────
liveOrTodo('T07: успешный запрос к доступной БД классифицируется PASS', 'T07', 'PASS только при реальном успехе', async () => {
  const r = await withDbClassified(async (c: Client) => { const x = await c.query<{ ok: string }>('select 1::text as ok'); return x.rows[0]?.ok; }, LIVE_URL);
  if (r.status !== 'ok') throw new Error(blockedEnvMarker(r.reason ?? 'transport'));
  expect(r.value).toBe('1');
});

// ── T08: недостижимая БД не может стать PASS ─────────────────────────────────────────
test('T08: при недоступной среде ни один статус раннера не равен PASS', async () => {
  const closed = await preflightDb('postgres://postgres:postgres@127.0.0.1:5439/vitauto_proto');
  expect(closed.ok).toBe(false);
  const verdicts: TestVerdict[] = ['PASS', 'FAIL', 'BLOCKED_ENV', 'NOT_RUN'];
  const runner: Array<'fail' | 'skip' | 'todo'> = ['fail', 'skip', 'todo'];
  const mapped = runner.map((s) => mapRunnerStatus(s, true));
  // по рангу skip/todo/fail → никогда не PASS (реальный 'pass' намеренно не в списке: он честный PASS)
  expect(mapped.filter((v) => v === 'PASS')).toEqual([]);
  expect(verdicts).toContain('BLOCKED_ENV');
  rec('T08', 'недоступная БД не даёт PASS', mapped.join(','), 'PASS', 'классификация статусов раннера');
});

// ── T09: ошибочный SQL не маскируется как BLOCKED (зеркало T02, отчётная строка) ─────
liveOrTodo('T09: ошибочный SQL не маскируется как BLOCKED', 'T09', 'FAIL (SQL не BLOCKED)', async () => {
  let thrown: unknown = null;
  try { await withDbClassified(async (c: Client) => { await c.query('select 1/0'); return 'never'; }, LIVE_URL); } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T10: реальный маршрут вызывается в тесте ──────────────────────────────────────────
test('T10: в r1-файле маршрут перехода вызывается реально (app.request), не заглушкой', () => {
  expect(R1_TEXT).toContain("request(ARM_ROUTE, { method: 'POST'"); // фактический HTTP-вызов
  expect(R1_TEXT).toContain('expect(res.status)'); // проверяется ответ маршрута
  rec('T10', 'реальный вызов HTTP-маршрута', 'static scan', 'PASS', R1_FILE);
});

// ── T11: неверный HTTP-статус вызывает FAIL ───────────────────────────────────────────
liveOrTodo('T11: ожидание неверного статуса (409≠200) пробрасывается → FAIL', 'T11', 'FAIL (неверный статус)', async () => {
  let thrown: unknown = null;
  try { await withDbClassified(async () => { expect(409).toBe(200); }, LIVE_URL); } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T12: нежелательная мутация вызывает FAIL ──────────────────────────────────────────
liveOrTodo('T12: расхождение «до/после» (мутация) пробрасывается → FAIL', 'T12', 'FAIL (мутация не скрыта)', async () => {
  let thrown: unknown = null;
  try { await withDbClassified(async () => { const before = 1; const after = 2; expect(after).toBe(before); }, LIVE_URL); } catch (e) { thrown = e; }
  expect(thrown).not.toBeNull();
});

// ── T13: успешный сценарий действительно даёт PASS (зеркало T07) ──────────────────────
liveOrTodo('T13: успешный сценарий → PASS', 'T13', 'PASS только при реальном успехе', async () => {
  const r = await withDbClassified(async (c: Client) => { const x = await c.query<{ ok: string }>('select 1::text as ok'); return x.rows[0]?.ok; }, LIVE_URL);
  if (r.status !== 'ok') throw new Error(blockedEnvMarker(r.reason ?? 'transport'));
  expect(r.value).toBe('1');
});

// ── T14: механизм классификации: BLOCKED/отсутствие вызова ≠ PASS; gate-код ───────────
test('T14: classifyLegacyReturn никогда не возвращает PASS; gateExitCode запрещает не-PASS', () => {
  expect(classifyLegacyReturn('BLOCKED')).toBe('BLOCKED_ENV');
  expect(classifyLegacyReturn('BLOCKED_ENV')).toBe('BLOCKED_ENV');
  expect(classifyLegacyReturn(undefined)).toBe('NOT_RUN');
  expect(classifyLegacyReturn('ok-value' as never)).toBe('NOT_RUN'); // значение без проверки — не PASS
  const rows: GateRecord[] = [
    { scenarioId: 'T01', command: '', expected: '', actual: '', exitCode: 0, status: 'PASS' },
    { scenarioId: 'T99', command: '', expected: '', actual: '', exitCode: null, status: 'PASS' },
  ];
  expect(gateExitCode(rows, MANDATORY)).toBe(1); // T01 OK, но обязательные T02..T14 не PASS → ненулевой код
  const allPass = MANDATORY.map((id) => ({ scenarioId: id, command: '', expected: '', actual: '', exitCode: 0, status: 'PASS' as TestVerdict }));
  expect(gateExitCode(allPass, MANDATORY)).toBe(0);
  rec('T14', 'совпадение классификации раннера и отчёта', 'mechanism', 'PASS', 'classifyLegacyReturn/gateExitCode');
});

afterAll(() => {
  writeClassification(RECORDS, BASE_SHA);
});