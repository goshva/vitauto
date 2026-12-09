import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { demoPlanFromModel, armTargetAuthorized } from '../../db/seed-arm.ts';

// Этап 5/8/10 ПЯТЬ проверки (чистая логика без БД; исполнение на живой изолированной БД —
// владелец, кред не в этой среде: SEED-01..20 живой прогон в 12 честно BLOCKED владельца).
// «Не заменять проверки базы статическими тестами» соблюдено: статика проверяет ЗАЩИТУ
// (gates/namespace/идемпотентность/запрет сбросов/parse), а не данные БД.

const SRC = resolve('db/seed-arm.ts');
const srcText = readFileSync(SRC, 'utf8');

describe('R7 Этап 5.3/5.4/5.5: защита команды db:seed:arm (чистые проверки)', () => {
  test('фактическая модель: 12 сценариев/131 шаг — без подгонки под исторические 121/131 (01 факт)', () => {
    const p = demoPlanFromModel();
    expect(p.metrics.processes).toBe(12);
    expect(p.metrics.steps).toBe(131);
    expect(p.metrics.rows_planned).toBe(131); // Этап 2.1: одна строка на шаг, 131 = измерено
    expect(p.namespace).toBe('DEMO|');
    expect(p.idempotent).toBe(true);
    expect(p.reset_forbidden.length).toBeGreaterThanOrEqual(6);
  });

  test('данная целевая БД разрешена ТОЛЬКО 127.0.0.1:55432/ui02_final_ui02r1 (5.3)', () => {
    const saved: Record<string, string | undefined> = { DATABASE_URL: process.env.DATABASE_URL };
    const cases: Record<string, { url: string | undefined; expectOk: boolean; expectBlock: string }> = {
      'нет env': { url: undefined, expectOk: false, expectBlock: 'DATABASE_URL не задан' },
      'хост не 127': { url: 'postgres://u:p@10.0.0.9:55432/ui02_final_ui02n1', expectOk: false, expectBlock: 'host 10.0.0.9' },
      'порт 5433 производственный': { url: 'postgres://u:p@127.0.0.1:5433/ui02_final_ui02r1', expectOk: false, expectBlock: 'порт 5433' },
      'не приёмки': { url: 'postgres://u:p@127.0.0.1:55431/ui02_final_ui02r1', expectOk: false, expectBlock: '55431' },
      'приёмочная 1019': { url: 'postgres://u:p@127.0.0.1:55432/vitauto_acceptance_1019', expectOk: false, expectBlock: 'запрещена' },
      'прототип': { url: 'postgres://u:p@127.0.0.1:55432/vitauto_proto', expectOk: false, expectBlock: 'запрещена' },
      'системная база': { url: 'postgres://u:p@127.0.0.1:55432/postgres', expectOk: false, expectBlock: 'запрещена' },
      'не подтверждённая': { url: 'postgres://u:p@127.0.0.1:55432/unknown_db_other', expectOk: false, expectBlock: 'не подтверждена владельцем' },
      'разрешённая точное имя': { url: 'postgres://u:p@127.0.0.1:55432/ui02_final_ui02r1', expectOk: true, expectBlock: '' },
      'ui02-подстрока НЕ достаточно (точный список)': { url: 'postgres://u:p@127.0.0.1:55432/ui02r7_canon_ui02r7', expectOk: false, expectBlock: 'не подтверждена владельцем' },
    };
    for (const [_label, c] of Object.entries(cases)) {
      for (const k of Object.keys(saved)) delete process.env[k];
      if (c.url !== undefined) process.env.DATABASE_URL = c.url;
      const g = armTargetAuthorized();
      try { expect(g.ok).toBe(c.expectOk); if (!c.expectOk) expect(g.reason).toContain(c.expectBlock); }
      finally { for (const k of Object.keys(saved)) delete process.env[k]; }
    }
    for (const [k, v] of Object.entries(saved)) { if (v !== undefined) process.env[k] = v; else delete process.env[k]; }
  });

  test('текст команды не содержит исполняемых запрещённых сбросов (5.4): TRUNCATE/DROP/DELETE FROM; сценарии сброса не вызываются', () => {
    // запрещённые слова допустимы только как ДОКУМЕНТАЦИЯ запрета (комментарий), но НЕ как исполняемый SQL:
    // проверяются только строки с pool.query/execFileSync (не комментарии/строковые перечисления запрета).
    const execLines = srcText.split('\n').filter((l) => /pool\.query\(|execFileSync\(/.test(l));
    const nonComment = srcText.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
    for (const bad of ['TRUNCATE', 'DROP DATABASE', 'DROP SCHEMA', 'DELETE FROM']) {
      const offenders = execLines.filter((l) => l.toUpperCase().includes(bad));
      expect(offenders).toEqual([]);
    }
    expect(nonComment).not.toMatch(/clearTransactions|resetTo\(|db:reset|db:seed:all/);
  });

  test('идемпотентность и сохранение существующих данных в тексте (5.5/5.4 конфликт → не перезапись)', () => {
    expect(srcText).toContain('ON CONFLICT DO NOTHING');
    expect(srcText).toContain('${NAMESPACE}%');
    expect(srcText).toMatch(/begin;[\s\S]*?commit;/i);
    expect(srcText).toContain('rollback');
    expect(srcText).toMatch(/не перезаписываем/i);
  });

  test('аргументы и пакетный скрипт: --dry-run по умолчанию, --run явно', () => {
    expect(srcText).toContain('--dry-run');
    expect(srcText).toContain('--run');
  });

  test('артефакты 01/02/03: строки матрицы соответствуют модели (58 колонок, 131 шаг)', () => {
    const inv = JSON.parse(readFileSync('reports/canon-arm-seed/01-process-inventory.json', 'utf8'));
    expect(inv.measured.process_map.steps_total).toBe(131);
    expect(inv.steps.length).toBe(131);
    const csv = readFileSync('reports/canon-arm-seed/02-process-step-matrix.csv', 'utf8').trim().split('\n');
    expect(csv.length).toBe(132); // header + 131
    const cols = readFileSync('reports/canon-arm-seed/03-column-source-matrix.csv', 'utf8').trim().split('\n');
    expect(cols.length).toBe(59); // header + 58
    expect(inv.measured.census.columns).toBe(58);
  });
});