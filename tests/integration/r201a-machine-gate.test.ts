// R2-01A — доказательные тесты машинного Gate. §4 RED (A01–A14) и §11 GREEN (негативные).
// Не трогает src/, миграции, seed, канон, ACL, бизнес-логику. Не выполняет мутаций БД:
// A12/A13 используют контролируемый адаптер preflight (§4), A14 — статика отсутствия
// очистки БД в Gate. Оригинальный XML — существующий reports/admin-ux-r2-01/.r201-matrix-live.xml.

import { test, expect } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  controlledPreflight,
  envVerdictFromPreflight,
  gateRowStatus,
  junitCounts,
  MANDATORY_IDS,
  runCredibility,
  type JunitCounts,
  type TestVerdict,
} from '../../scripts/junit-parser.ts';

const ROOT = import.meta.dir.replace(/\\/g, '/').replace(/\/tests\/integration$/, '');
const ORIGINAL_XML = join(ROOT, 'reports', 'admin-ux-r2-01', '.r201-matrix-live.xml');
const FIXTURE_DIR = import.meta.dir;

const writeXml = (name: string, content: string): string => {
  const p = join(FIXTURE_DIR, name);
  writeFileSync(p, content);
  return p;
};

const PASS_XML_14 = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="14" assertions="31" failures="0" skipped="0" time="1.0296282">
  <testsuite name="tests/integration/r201a-matrix.test.ts" tests="14" failures="0" skipped="0">
    ${MANDATORY_IDS.map((id) => `<testcase name="${id}: ok" file="tests/integration/r201a-matrix.test.ts" line="1" assertions="2" />`).join('\n    ')}
  </testsuite>
</testsuites>`;

const FAIL_XML = writeXml('.r201a-fail.xml', `<?xml version="1.0"?><testsuites tests="1" failures="1" skipped="0"><testsuite tests="1"><testcase name="T02: sql" assertions="1"><failure>division by zero</failure></testcase></testsuite></testsuites>`);
const SKIP_XML = writeXml('.r201a-skip.xml', `<?xml version="1.0"?><testsuites tests="3" failures="0" skipped="1"><testsuite tests="3"><testcase name="T02: a" /><testcase name="T05: b"><skipped/></testcase><testcase name="T09: c" /></testsuite></testsuites>`);
const MISSING_CASE_XML = writeXml('.r201a-missing-case.xml', `<?xml version="1.0"?><testsuites tests="2" failures="0" skipped="0"><testsuite tests="2"><testcase name="T01: ok" /><testcase name="T02: ok" /></testsuite></testsuites>`);
const NO_FILE = join(FIXTURE_DIR, '.r201a-no-such-file.xml');
const CORRUPT_XML = writeXml('.r201a-corrupt.xml', '<testsuites tests="1"><testsuite><testcase name="T01">');
const DUP_XML = writeXml('.r201a-dup.xml', `<?xml version="1.0"?><testsuites tests="2" failures="1" skipped="0"><testsuite tests="2"><testcase name="T01: first" /><testcase name="T01: second"><failure>dup</failure></testcase></testsuite></testsuites>`);
const OLD_XML = writeXml('.r201a-old.xml', `<?xml version="1.0"?><testsuites tests="1" failures="0" skipped="0"><testsuite tests="1"><testcase name="T01: stale" /></testsuite></testsuites>`);
const CHAR_XML = writeXml('.r201a-chars.xml', `<?xml version="1.0"?><testsuites tests="2" failures="0" skipped="0"><testsuite tests="2"><testcase name="T01: a &amp; b &lt; c &quot; d" /><testcase name="T02: é ДО 文" /></testsuite></testsuites>`);

function originalCounts(): JunitCounts { return junitCounts(ORIGINAL_XML); }
function verdictOf(jc: JunitCounts, id: string): TestVerdict { return gateRowStatus(jc.byName, id); }

// ── §4 RED: оригинальный дефект ────────────────────────────────────────────────────
test('A01: оригинальный XML разбирается как 14 PASS (счётчик заголовка = факт)', () => {
  const jc = originalCounts();
  expect(jc.pass).toBe(14);
  expect(jc.fail).toBe(0);
  expect(jc.skip).toBe(0);
  expect(jc.testcaseCount).toBe(14);
  expect(jc.countsMatchHeader).toBe(true);
});

test('A02: извлечение идентификаторов — T01–T14, без пропусков', () => {
  expect(Array.from(originalCounts().byName.keys()).sort()).toEqual(MANDATORY_IDS);
});

test('A03: полный статус — PASS, не «P» и не однобуквенное сокращение', () => {
  const byName = originalCounts().byName;
  for (const id of MANDATORY_IDS) expect(gateRowStatus(byName, id)).toBe('PASS');
});

test('T03b: спецсимволы XML в name не ломают извлечение', () => {
  const jc = junitCounts(CHAR_XML);
  expect(verdictOf(jc, 'T01')).toBe('PASS');
  expect(verdictOf(jc, 'T02')).toBe('PASS');
});

test('A04: XML с failure → FAIL (не PASS, не NOT_RUN)', () => {
  const jc = junitCounts(FAIL_XML);
  expect(verdictOf(jc, 'T02')).toBe('FAIL');
  expect(jc.fail).toBe(1);
});

test('A05: XML со skipped → SKIP (не PASS)', () => {
  const jc = junitCounts(SKIP_XML);
  expect(verdictOf(jc, 'T05')).toBe('SKIP');
  expect(jc.skip).toBe(1);
});

test('A06: отсутствующий testcase → NOT_RUN (не PASS)', () => {
  const jc = junitCounts(MISSING_CASE_XML);
  expect(verdictOf(jc, 'T03')).toBe('NOT_RUN');
  expect(jc.byName.has('T03')).toBe(false);
});

test('A07: отсутствующий XML → ошибка доказательства (пустые счётчики, не PASS)', () => {
  const jc = junitCounts(NO_FILE);
  expect(jc.pass).toBe(0);
  expect(jc.byName.size).toBe(0);
});

test('A08: повреждённый XML → ошибка доказательства (не PASS)', () => {
  const jc = junitCounts(CORRUPT_XML);
  expect(jc.pass).toBe(0);
  expect(verdictOf(jc, 'T01')).not.toBe('PASS');
});

test('A09: exit code null → неуспешный запуск (не успех)', () => {
  const cr = runCredibility({ status: null, signal: null }, NO_FILE, Date.now());
  expect(cr.exitCode).toBeNull();
  expect(cr.hasJunit).toBe(false);
});

test('A10: exit code 1 → FAIL запуска (не 0)', () => {
  expect(runCredibility({ status: 1, signal: null }, FAIL_XML, Date.now()).exitCode).toBe(1);
});

test('A11: отсутствующий обязательный Gate → NOT_ACCEPTED', () => {
  const rows = new Map<string, TestVerdict>(MANDATORY_IDS.slice(0, 13).map((id) => [id, 'PASS'] as const));
  expect(MANDATORY_IDS.some((id) => gateRowStatus(rows, id) !== 'PASS')).toBe(true);
});

test('A12: недоступная БД на порту 5433 → BLOCKED_ENV (не PASS), решает preflight, не подстрока URL', () => {
  const preflight = controlledPreflight(false, 'TEST_ADAPTER: контур 5433 недоступен (§4 контролируемый адаптер)');
  const verdict = envVerdictFromPreflight(preflight, 'postgres://postgres:postgres@127.0.0.1:5433/vitauto_r201_scratch2');
  expect(verdict).toBe('BLOCKED_ENV'); // URL содержит 5433, но preflight не пройден → не PASS
});

test('A13: доступная БД на другом порту → доступна (по preflight, не по строке URL)', () => {
  const preflight = controlledPreflight(true, 'TEST_ADAPTER: контур на другом порту достигнут (§4)');
  const verdict = envVerdictFromPreflight(preflight, 'postgres://postgres:postgres@127.0.0.1:5439/vitauto_proto');
  expect(verdict).toBe('PASS'); // решает результат preflight, а не «другой порт ≠ 5433» в строке
});

test('A14: очистка чужой БД запрещена — в Gate нет очистки БД (§9)', () => {
  const gate = readFileSync(join(ROOT, 'scripts', 'r201-gate.ts'), 'utf8');
  const parser = readFileSync(join(ROOT, 'scripts', 'junit-parser.ts'), 'utf8');
  expect(gate.toLowerCase().includes('drop database')).toBe(false);
  expect(parser.toLowerCase().includes('drop database')).toBe(false);
  expect(gate.toLowerCase().includes('cleanup')).toBe(true); // cleanup() — только временный файл
});

// ── §11 GREEN: негативные проверки механизма ────────────────────────────────────────
test('GREEN-1: подменить один PASS на FAIL → итог не ACCEPTED', () => {
  const rows = new Map<string, TestVerdict>(MANDATORY_IDS.map((id) => [id, 'PASS'] as const));
  rows.set('T07', 'FAIL');
  expect(MANDATORY_IDS.every((id) => gateRowStatus(rows, id) === 'PASS')).toBe(false);
});

test('GREEN-2: удалить один обязательный testcase → итог не ACCEPTED', () => {
  const rows = new Map<string, TestVerdict>(MANDATORY_IDS.filter((id) => id !== 'T11').map((id) => [id, 'PASS'] as const));
  expect(MANDATORY_IDS.some((id) => gateRowStatus(rows, id) !== 'PASS')).toBe(true);
});

test('GREEN-3: повреждённый XML → итог не ACCEPTED', () => {
  const jc = junitCounts(CORRUPT_XML);
  expect(MANDATORY_IDS.every((id) => gateRowStatus(jc.byName, id) === 'PASS')).toBe(false);
});

test('GREEN-4: дубликат идентификатора → итог не ACCEPTED (последний факт FAIL доминирует)', () => {
  const jc = junitCounts(DUP_XML);
  expect(jc.byName.get('T01')).toBe('FAIL');
  expect(MANDATORY_IDS.every((id) => gateRowStatus(jc.byName, id) === 'PASS')).toBe(false);
});

test('GREEN-5: аварийное завершение процесса → итог не ACCEPTED', () => {
  const cr = runCredibility({ status: null, signal: 'SIGTERM' }, OLD_XML, Date.now());
  const ok = cr.exitCode === 0 && cr.hasJunit && cr.junitNewerThanRunStart && cr.signal === null;
  expect(ok).toBe(false);
});

test('GREEN-6: старый XML от другого запуска → итог не ACCEPTED', () => {
  const cr = runCredibility({ status: 0, signal: null }, OLD_XML, Date.now() + 1_000_000);
  expect(cr.junitNewerThanRunStart).toBe(false); // §7: устаревший JUnit исключён
  expect(cr.exitCode === 0 && cr.hasJunit && cr.junitNewerThanRunStart).toBe(false);
});

test('GREEN-7: валидный XML со всеми обязательными PASS → парсер возвращает корректный результат', () => {
  const file = writeXml('.r201a-all-pass.xml', PASS_XML_14);
  const jc = junitCounts(file);
  expect(jc.pass).toBe(14);
  expect(jc.fail).toBe(0);
  expect(jc.skip).toBe(0);
  expect(jc.countsMatchHeader).toBe(true);
  expect(MANDATORY_IDS.every((id) => gateRowStatus(jc.byName, id) === 'PASS')).toBe(true);
});