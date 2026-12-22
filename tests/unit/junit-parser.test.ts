// @ts-nocheck
// ADMIN-UX-R2-01A.1 — обязательные тесты парсера JUnit (P01–P13).
// Каждый тест фактически вызывает junitCounts() (запрещено подменять проверкой строк
// исходного кода парсера). Не трогает src/, миграции, БД, UI, бизнес-логику.

import { test, expect } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { junitCounts, gateRowStatus, MANDATORY_IDS, type JunitCounts, type TestVerdict } from '../../scripts/junit-parser.ts';

const ROOT = import.meta.dir.replace(/\\/g, '/').replace(/\/tests\/unit$/, '');
const ORIGINAL_XML = join(ROOT, 'reports', 'admin-ux-r2-01', '.r201-matrix-live.xml');
const FIXTURE_DIR = import.meta.dir;

const writeXml = (name: string, content: string): string => {
  const p = join(FIXTURE_DIR, name);
  writeFileSync(p, content);
  return p;
};

const verdictOf = (jc: JunitCounts, id: string): TestVerdict => gateRowStatus(jc.byName, id);
const allMandatoryPass = (jc: JunitCounts) => MANDATORY_IDS.every((id) => verdictOf(jc, id) === 'PASS');

const ORIGINAL_EXPECT = { total: 14, passed: 14, failed: 0, skipped: 0, assertions: 31 };

// ── P01: оригинальный JUnit XML → 14 PASS ─────────────────────────────────────────
test('P01: оригинальный JUnit XML разбирается как 14 PASS', () => {
  const jc = junitCounts(ORIGINAL_XML);
  expect(jc.pass).toBe(ORIGINAL_EXPECT.passed);
  expect(jc.fail).toBe(ORIGINAL_EXPECT.failed);
  expect(jc.skip).toBe(ORIGINAL_EXPECT.skipped);
  expect(jc.testcaseCount).toBe(ORIGINAL_EXPECT.total);
  expect(jc.countsMatchHeader).toBe(true);
  expect(jc.headerDeclared?.assertions).toBe(ORIGINAL_EXPECT.assertions);
  expect(jc.error).toBeNull();
  expect(Array.from(jc.byName.keys()).sort()).toEqual(MANDATORY_IDS);
  expect(allMandatoryPass(jc)).toBe(true);
});

// ── P02: самозакрывающийся testcase → PASS ────────────────────────────────────────
test('P02: самозакрывающийся testcase → PASS', () => {
  const file = writeXml('.p02-selfclose.xml', '<?xml version="1.0"?><testsuites tests="1" failures="0" skipped="0"><testsuite tests="1"><testcase name="T02: self-close" /></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T02')).toBe('PASS');
  expect(jc.pass).toBe(1);
});

// ── P03: testcase с failure → FAIL ────────────────────────────────────────────────
test('P03: testcase с failure → FAIL', () => {
  const file = writeXml('.p03-failure.xml', '<?xml version="1.0"?><testsuites tests="1" failures="1" skipped="0"><testsuite tests="1"><testcase name="T03: div"><failure>division by zero</failure></testcase></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T03')).toBe('FAIL');
  expect(jc.fail).toBe(1);
});

// ── P04: testcase с error → FAIL ──────────────────────────────────────────────────
test('P04: testcase с error → FAIL', () => {
  const file = writeXml('.p04-error.xml', '<?xml version="1.0"?><testsuites tests="1" failures="1" skipped="0"><testsuite tests="1"><testcase name="T04: boom"><error>TypeError: boom</error></testcase></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T04')).toBe('FAIL');
  expect(jc.fail).toBe(1);
});

// ── P05: testcase со skipped → SKIP ───────────────────────────────────────────────
test('P05: testcase со skipped → SKIP', () => {
  const file = writeXml('.p05-skipped.xml', '<?xml version="1.0"?><testsuites tests="1" failures="0" skipped="1"><testsuite tests="1"><testcase name="T05: skipped"><skipped/></testcase></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T05')).toBe('SKIP');
  expect(jc.skip).toBe(1);
});

// ── P06: смешанные самозакрывающиеся и обычные элементы → корректный результат каждого
test('P06: смешанные самозакрывающиеся и обычные элементы → корректный результат каждого', () => {
  const file = writeXml('.p06-mixed.xml', '<?xml version="1.0"?><testsuites tests="4" failures="1" skipped="1"><testsuite tests="4">'
    + '<testcase name="T01: a" />'
    + '<testcase name="T02: b"><failure>boom</failure></testcase>'
    + '<testcase name="T03: c"><skipped/></testcase>'
    + '<testcase name="T04: d"><system-out>ok</system-out></testcase>'
    + '</testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T01')).toBe('PASS');
  expect(verdictOf(jc, 'T02')).toBe('FAIL');
  expect(verdictOf(jc, 'T03')).toBe('SKIP');
  expect(verdictOf(jc, 'T04')).toBe('PASS');
  expect(jc.pass).toBe(2);
  expect(jc.fail).toBe(1);
  expect(jc.skip).toBe(1);
  expect(jc.testcaseCount).toBe(4);
});

// ── P07: дубликат обязательного идентификатора → Ошибка ───────────────────────────
test('P07: дубликат обязательного идентификатора → ошибка', () => {
  const file = writeXml('.p07-dup.xml', '<?xml version="1.0"?><testsuites tests="2" failures="1" skipped="0"><testsuite tests="2">'
    + '<testcase name="T01: first" /><testcase name="T01: second"><failure>dup</failure></testcase>'
    + '</testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(jc.error).toBeTruthy();
  expect(jc.byName.get('T01')).toBe('FAIL'); // последний фактический результат побеждает
  expect(allMandatoryPass(jc)).toBe(false);
});

// ── P08: повреждённый XML → Ошибка ────────────────────────────────────────────────
test('P08: повреждённый XML → ошибка', () => {
  const file = writeXml('.p08-corrupt.xml', '<testsuites tests="1"><testsuite><testcase name="T01">');
  const jc = junitCounts(file);
  expect(jc.error).toBeTruthy();
  expect(jc.pass).toBe(0);
  expect(verdictOf(jc, 'T01')).not.toBe('PASS');
});

// ── P09: несоответствие счётчиков XML фактическим результатам → Ошибка ─────────────
test('P09: несоответствие счётчиков XML фактическим результатам → ошибка', () => {
  const file = writeXml('.p09-mismatch.xml', '<?xml version="1.0"?><testsuites tests="5" failures="0" skipped="0"><testsuite tests="5"><testcase name="T01: only" /></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(jc.error).toBeTruthy();
  expect(jc.countsMatchHeader).toBe(false);
  expect(jc.testcaseCount).toBe(1);
});

// ── P10: отсутствующий обязательный идентификатор → NOT_RUN, не PASS ──────────────
test('P10: отсутствующий обязательный идентификатор → NOT_RUN, не PASS', () => {
  const file = writeXml('.p10-missing.xml', '<?xml version="1.0"?><testsuites tests="1" failures="0" skipped="0"><testsuite tests="1"><testcase name="T01: only" /></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T05')).toBe('NOT_RUN');
  expect(verdictOf(jc, 'T05')).not.toBe('PASS');
  expect(jc.byName.has('T05')).toBe(false);
});

// ── P11: изменённый порядок атрибутов → корректный результат ──────────────────────
test('P11: изменённый порядок атрибутов → корректный результат', () => {
  const file = writeXml('.p11-order.xml', '<?xml version="1.0"?><testsuites tests="2" failures="0" skipped="0"><testsuite tests="2">'
    + '<testcase classname="c" time="0.1" assertions="2" file="f.ts" line="9" name="T11: reordered" />'
    + '<testcase assertions="3" name="T12: late-name" time="0.2">'
    + '</testcase></testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T11')).toBe('PASS');
  expect(verdictOf(jc, 'T12')).toBe('PASS');
  expect(jc.pass).toBe(2);
});

// ── P12: несколько testsuite → корректная агрегация ───────────────────────────────
test('P12: несколько testsuite → корректная агрегация', () => {
  const file = writeXml('.p12-multi.xml', '<?xml version="1.0"?><testsuites tests="3" failures="0" skipped="0">'
    + '<testsuite tests="2"><testcase name="T01: a" /><testcase name="T02: b" /></testsuite>'
    + '<testsuite tests="1"><testcase name="T03: c" /></testsuite>'
    + '</testsuites>');
  const jc = junitCounts(file);
  expect(jc.testcaseCount).toBe(3);
  expect(jc.pass).toBe(3);
  expect(verdictOf(jc, 'T01')).toBe('PASS');
  expect(verdictOf(jc, 'T02')).toBe('PASS');
  expect(verdictOf(jc, 'T03')).toBe('PASS');
  expect(jc.countsMatchHeader).toBe(true);
  expect(jc.error).toBeNull();
});

// ── P13: XML-экранирование → корректный разбор ────────────────────────────────────
test('P13: XML-экранирование → корректный разбор', () => {
  const file = writeXml('.p13-entities.xml', '<?xml version="1.0"?><testsuites tests="2" failures="0" skipped="0"><testsuite tests="2">'
    + '<testcase name="T01: a &amp; b &lt; c &quot; d" />'
    + '<testcase name="T02: é ДО 文" />'
    + '</testsuite></testsuites>');
  const jc = junitCounts(file);
  expect(verdictOf(jc, 'T01')).toBe('PASS');
  expect(verdictOf(jc, 'T02')).toBe('PASS');
  expect(jc.pass).toBe(2);
  expect(jc.error).toBeNull();
});