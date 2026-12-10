// R2-01 — достоверная классификация результатов интеграционных проверок.
//
// Первопричина дефекта R1: тест перехватывал ОДНИМ catch и ошибку среды (недоступный
// PostgreSQL), и ошибки проверяемого поведения (SQL, ограничения БД, assertions), после
// чего «тихий return» регистрировал тест как PASS. Здесь эти случаи РАЗДЕЛЕНЫ:
//   1. preflight среды — отдельный шаг ДО выполнения проверяемого поведения;
//   2. сам вызов выполняется БЕЗ catch-all: SQL-ошибки и assertions пробрасываются (FAIL);
//   3. транспортный сбой после успешного preflight классифицируется как BLOCKED_ENV;
//   4. bun:test не имеет статуса BLOCKED_ENV — он реализован preflight (skip) + машинным
//      gate-файлом: заблокированный контур НЕ может дать PASS (runner skip ≠ pass, а gate
//      завершается ненулевым кодом, пока есть BLOCKED_ENV/FAIL).
//
// Контракт подключения — СУЩЕСТВУЮЩИЙ: MAINTENANCE_DATABASE_URL/DATABASE_URL (см.
// tests/helpers/scratch.ts, db/migrate.ts, src/db.ts). Никакие новые креды не вводятся;
// строка-фоллбэк ниже — штатный тестовый адрес приложения из src/db.ts (без пароля),
// применяется только когда контур не задан env, и preflight всё равно определяет
// фактическую достижимость (недостижимый адрес → BLOCKED_ENV, никогда PASS).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

export type TestVerdict = 'PASS' | 'FAIL' | 'BLOCKED_ENV' | 'NOT_RUN';

export const REPO_TEST_DB_FALLBACK = 'postgres://postgres:postgres@127.0.0.1:5434/vitauto_proto';

export interface GateRecord {
  scenarioId: string;
  command: string;
  expected: string;
  actual: string;
  exitCode: number | null;
  status: TestVerdict;
  evidence?: string;
  blockedReason?: string;
  sha?: string;
}

export const REPORT_DIR = join(import.meta.dir, '..', '..', 'reports', 'admin-ux-r2-01');

export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return raw;
  }
}

export function resolveTestDbUrl(): string {
  return process.env.MAINTENANCE_DATABASE_URL ?? process.env.DATABASE_URL ?? REPO_TEST_DB_FALLBACK;
}

export interface PreflightResult {
  ok: boolean;
  reason?: string;
  urlRedacted: string;
}

/** Шаг 1. Отдельная проверка доступности среды. НЕ выполняет проверяемое поведение. */
export async function preflightDb(urlOverride?: string): Promise<PreflightResult> {
  const url = urlOverride ?? resolveTestDbUrl();
  const redacted = redactUrl(url);
  if (!url) {
    return { ok: false, reason: 'NO_DB_CONFIG: MAINTENANCE_DATABASE_URL/DATABASE_URL не заданы и нет fallback-контура', urlRedacted: redacted };
  }
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 3_000 });
  try {
    await c.connect();
    await c.query('select 1 as ok');
    await c.end().catch(() => {});
    return { ok: true, urlRedacted: redacted };
  } catch (e) {
    const m = (e as Error).message ?? '';
    await c.end().catch(() => {});
    if (m.includes('ECONNREFUSED') || m.includes('ETIMEDOUT') || m.includes('ENOTFOUND') || m.includes('EAI_AGAIN')) {
      return { ok: false, reason: `DB_UNREACHABLE: ${m.split('\n')[0]}`, urlRedacted: redacted };
    }
    if (m.includes('authentication failed') || m.includes('no pg_hba.conf') || m.includes('password authentication')) {
      return { ok: false, reason: `DB_AUTH: ${m.split('\n')[0]}`, urlRedacted: redacted };
    }
    if (m.includes('does not exist') && m.toLowerCase().includes('database')) {
      return { ok: false, reason: `DB_MISSING: ${m.split('\n')[0]}`, urlRedacted: redacted };
    }
    return { ok: false, reason: `DB_PREFLIGHT_ERROR: ${m.split('\n')[0]}`, urlRedacted: redacted };
  }
}

/**
 * Шаг 2–3. Выполнение проверяемого поведения БЕЗ catch-all.
 * - SQL-ошибки, нарушения ограничений, исключения fn → пробрасываются (FAIL теста).
 * - Транспортный сбой (соединение умерло после preflight) → BLOCKED_ENV.
 * Ошибки assertions живут в теле теста и этим обёрткой вообще не перехватываются.
 */
export async function withDbClassified<T>(
  fn: (c: Client) => Promise<T>,
  urlOverride?: string,
): Promise<{ status: 'ok'; value: T } | { status: 'blocked'; reason: string }> {
  const pre = await preflightDb(urlOverride);
  if (!pre.ok) return { status: 'blocked', reason: pre.reason ?? 'preflight failed' };
  const url = urlOverride ?? resolveTestDbUrl();
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 3_000 });
  try {
    await c.connect();
    const value = await fn(c);
    await c.end().catch(() => {});
    return { status: 'ok', value };
  } catch (e) {
    await c.end().catch(() => {});
    const m = (e as Error).message ?? '';
    if (m.includes('ECONNREFUSED') || m.includes('ETIMEDOUT') || m.includes('connection is closed') || m.includes('terminating connection')) {
      return { status: 'blocked', reason: `DB_TRANSPORT: ${m.split('\n')[0]}` };
    }
    throw e; // SQL / ограничения / прочее поведение → FAIL, не BLOCKED_ENV
  }
}

/** Классификация «старого» паттерна (R1): возвращаемое 'BLOCKED' + тихий return. */
export function classifyLegacyReturn(value: unknown): TestVerdict {
  if (value === 'BLOCKED' || value === 'BLOCKED_ENV') return 'BLOCKED_ENV';
  return 'NOT_RUN'; // тело теста не проверяло операцию — PASS быть не может
}

/** Машинный вердикт строки раннера (junit: pass/fail/skip) в единую систему. */
export function mapRunnerStatus(runnerStatus: 'pass' | 'fail' | 'skip' | 'todo' | 'other', blockedHint = false): TestVerdict {
  if (runnerStatus === 'pass') return 'PASS';
  if (runnerStatus === 'fail') return 'FAIL';
  if (runnerStatus === 'skip') return blockedHint ? 'BLOCKED_ENV' : 'NOT_RUN';
  if (runnerStatus === 'todo') return 'NOT_RUN';
  return 'NOT_RUN';
}

export const BLOCKED_ENV_MARKER = 'R2-01-BLOCKED_ENV';

export function blockedEnvMarker(reason: string): string {
  return `${BLOCKED_ENV_MARKER}: ${reason}`;
}

export function writeClassification(records: GateRecord[], sha: string): string {
  mkdirSync(REPORT_DIR, { recursive: true });
  const payload = {
    sha,
    generatedAt: new Date().toISOString(),
    dbContract: 'MAINTENANCE_DATABASE_URL/DATABASE_URL (существующий; без новых кредов)',
    dbUrlRedacted: redactUrl(resolveTestDbUrl()),
    records,
    gate: {
      mandatory: ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14'],
      rule: 'exit 0 только когда каждая обязательная строка PASS; BLOCKED_ENV/FAIL/NOT_RUN → exit 1',
    },
  };
  const p = join(REPORT_DIR, '02-test-classification.json');
  writeFileSync(p, JSON.stringify(payload, null, 2) + '\n');
  return p;
}

export function writeEvidence(name: string, payload: Record<string, unknown>): string {
  mkdirSync(REPORT_DIR, { recursive: true });
  const p = join(REPORT_DIR, `${name}.json`);
  writeFileSync(p, JSON.stringify(payload, null, 2) + '\n');
  return p;
}

/** Шаг 4/gate: ненулевой код, пока есть не-PASS среди обязательных строк. */
export function gateExitCode(records: GateRecord[], mandatory: string[]): number {
  const byId = new Map(records.map((r) => [r.scenarioId, r]));
  for (const id of mandatory) {
    const r = byId.get(id);
    if (!r || r.status !== 'PASS') return 1;
  }
  return 0;
}