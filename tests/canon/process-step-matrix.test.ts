// §4.3-канон: матрица «сценарий × шаг» процесса (runtime-артефакт `db/process-map.json`).
// Цель: карта процессов (12 сценариев / 131 шаг / 36 узлов в шагах / 45 узлов модели) остаётся
// единственным источником истины для приложения (src/domain/process-map.ts) и сидов:
//  - структурная целостность артефакта (счётчики, последовательность шагов, статусы/роли/узлы);
//  - артефакт в репозитории == артефакт, который линкует приложение (импорт модуля = тот же файл);
//  - паритет сидов: 12 имён db/seed/processes/*.sql == 12 id карты (анти-дрейф при новом сценарии);
//  - сверка с каноном модели spec/canon/processes.json: расходование объявлено явно
//    (RUNTIME_ONLY — repair_stock живёт в runtime-карте и сиде, но ещё не внесён в
//    spec/canon — задекларированный дрейф, а не молчаливое расхождение);
//  - эксклюзивные узлы сценариев (N4, M17/K9, M13/A3, M16, M19, …) присутствуют в карте —
//    матрица покрытия (101) ссылается на них, иначе покрытие «эксклюзивных веток» непроверяемо;
//  - словарь статусов зафиксирован контрактом: `to_stock` в карте НЕТ (это статус строки в БД,
//    см. canon-step-runner — свертка словаря БД против карты ∈ map.statuses ∪ {to_stock}).
// Bun-only JSON + fs, без БД.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { PROCESSES, TOTAL_STEPS, processById, ROLE_TITLES } from '../../src/domain/process-map.ts';

const ROOT = resolve(import.meta.dir, '..', '..');
const raw = JSON.parse(readFileSync(join(ROOT, 'db', 'process-map.json'), 'utf8')) as {
  generated: { scenarios: number; nodes: number };
  statuses: string[];
  scenarios: { id: string; group: string; steps: { n: number; nodes: string[]; titles: string[]; roles: string[]; status: string | null }[] }[];
};
const rawById = new Map(raw.scenarios.map((s) => [s.id, s]));
const moduleById = new Map(PROCESSES.map((p) => [p.id, p]));

const EXPECTED_STATUSES = [
  'acceptance', 'assembly', 'closed', 'in_transit', 'new', 'ordered',
  'paid', 'ready_to_ship', 'reserve', 'return', 'shipped',
];
const ROLE_KEYS = Object.keys(ROLE_TITLES);
const SEED_DIR = join(ROOT, 'db', 'seed', 'processes');
const RUNTIME_ONLY: readonly string[] = ['repair_stock']; // задекларированный дрейф: в spec/canon ещё нет

function seedIds(): string[] {
  return readdirSync(SEED_DIR)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => f.replace(/\.sql$/, ''))
    .sort();
}

function uniqueStepNodes(): Set<string> {
  const s = new Set<string>();
  for (const sc of raw.scenarios) for (const st of sc.steps) for (const n of st.nodes) s.add(n);
  return s;
}

describe('§4.3 process-step matrix — артефакт карты = источник истины (12/131/36/45, без БД)', () => {
  test('счётчики: 12 сценариев, 131 шаг, 36 уникальных узлов в шагах, 45 узлов модели', () => {
    expect(raw.scenarios).toHaveLength(12);
    expect(raw.generated.scenarios).toBe(12);
    expect(raw.generated.nodes).toBe(45);
    const total = raw.scenarios.reduce((sum, s) => sum + s.steps.length, 0);
    expect(total).toBe(131);
    expect(TOTAL_STEPS).toBe(131);
    expect(uniqueStepNodes().size).toBe(36);
  });

  test('артефакт в репозитории == артефакт, который читает приложение (тот же файл через модуль)', () => {
    expect(PROCESSES).toHaveLength(12);
    for (const p of PROCESSES) {
      const m = moduleById.get(p.id);
      expect(m).toBeDefined();
      const r = rawById.get(p.id);
      expect(r).toBeDefined();
      expect(p.steps.map((s) => s.n)).toEqual(r!.steps.map((s) => s.n));
      expect(p.steps.map((s) => s.status)).toEqual(r!.steps.map((s) => s.status));
      expect(p.steps.map((s) => s.nodes.slice().sort().join(','))).toEqual(
        r!.steps.map((s) => s.nodes.slice().sort().join(',')),
      );
      expect(p.steps.map((s) => s.roles.slice().sort().join(','))).toEqual(
        r!.steps.map((s) => s.roles.slice().sort().join(',')),
      );
    }
  });

  test('паритет сидов: 12 файлов db/seed/processes/*.sql == 12 id карты (анти-дрейф нового сценария)', () => {
    const fileIds = seedIds();
    expect(fileIds).toHaveLength(12);
    expect(fileIds).toEqual([...rawById.keys()].sort());
  });

  test('сверка с каноном модели: spec/canon/processes.json ⊆ runtime ∪ RUNTIME_ONLY (дрейф задекларирован)', () => {
    let canon: { scenarios: { id: string }[] } | null = null;
    try {
      canon = JSON.parse(readFileSync(join(ROOT, 'spec', 'canon', 'processes.json'), 'utf8'));
    } catch {
      // файл канона отсутствует в контуре — сам по себе красный флаг, но не блокирует runtime-паритет
    }
    if (canon) {
      const canonIds = new Set(canon.scenarios.map((s) => s.id));
      for (const id of canonIds) {
        expect(rawById.has(id) || RUNTIME_ONLY.includes(id)).toBe(true);
      }
      for (const id of RUNTIME_ONLY) {
        if (!canonIds.has(id)) {
          // repair_stock: задекларированное расхождение — присутствует в карте и сиде, отсутствует в каноне
          expect(rawById.has(id)).toBe(true);
          expect(seedIds()).toContain(id);
        }
      }
      const undeclared = [...rawById.keys()].filter((id) => !canonIds.has(id) && !RUNTIME_ONLY.includes(id));
      expect(undeclared).toEqual([]); // любой НОВЫЙ дрейф — красный
    }
  });

  test('шаги: n последовательно 1..len, nodes/titles выровнены, роли ⊆ ROLE_TITLES, статус ∈ карта∪null', () => {
    const statusSet = new Set<string>(EXPECTED_STATUSES);
    for (const sc of raw.scenarios) {
      const steps = sc.steps;
      expect(steps.length).toBeGreaterThan(0);
      steps.forEach((st, i) => {
        expect(st.n).toBe(i + 1);
        expect(st.nodes.length).toBeGreaterThan(0);
        expect(st.titles).toHaveLength(st.nodes.length);
        for (const role of st.roles) expect(ROLE_KEYS).toContain(role);
        expect(st.status === null || statusSet.has(st.status)).toBe(true); // D1 guard: "" недопустим — только null
      });
    }
  });

  test('словарь статусов карты = фиксированный контракт 11 (to_stock в карте отсутствует — он в БД)', () => {
    expect(raw.statuses).toHaveLength(11);
    expect([...raw.statuses].sort()).toEqual([...EXPECTED_STATUSES].sort());
    expect(raw.statuses).not.toContain('to_stock');
  });

  test('роли: все 6 кодов ROLE_TITLES встречаются в шагах; admin — только virtual_buy:5', () => {
    const used = new Set<string>();
    let adminAt: string[] = [];
    for (const sc of raw.scenarios) for (const st of sc.steps) {
      for (const r of st.roles) used.add(r);
      if (st.roles.includes('admin')) adminAt.push(`${sc.id}:${st.n}`);
    }
    for (const k of ROLE_KEYS) expect(used.has(k)).toBe(true);
    expect(adminAt).toEqual(['virtual_buy:5']);
  });

  test('эксклюзивные узлы сценариев присутствуют в шагах карты (матрица покрытия ссылается на них)', () => {
    const nodes = uniqueStepNodes();
    const exclusives = [
      'N4', 'M17', 'K9', // delivery_split:7-8 (дозаказ/разделение доставки)
      'M13', 'A3', // virtual_buy:4-5
      'M16', 'P3', // cancel_supplier:8/9, return:6, return_mgr:3
      'M19', 'K6', 'N3', // return:2-3/5, return_mgr:2, return_internal:3
      'M10', // defect:2, return_internal:4
      'G4', 'G5', // car_repair:16, repair_stock:9
    ];
    for (const n of exclusives) expect(nodes.has(n)).toBe(true);
  });

  test('внепроцессные узлы: 45 − 36 = 9 не входят ни в один шаг (MOV/НСИ/опознание/создание номенклатуры/шаги ремонта)', () => {
    const inSteps = uniqueStepNodes();
    expect(inSteps.size).toBe(36);
    expect(raw.generated.nodes).toBe(45);
    expect(raw.generated.nodes - inSteps.size).toBe(9);
  });
});