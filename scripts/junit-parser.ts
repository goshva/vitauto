// @ts-nocheck
// R2-01A — доказательный парсер JUnit XML и классификатор Gate (§5–§8, §10).
// Единственный источник разбора JUnit для tests/integration/r201a-machine-gate.test.ts и
// scripts/r201-gate.ts. НЕ выполняет мутаций БД и не выполняет очистку БД (§9).
//
// §5: надёжный разбор строго определённого подмножества JUnit XML (не бесконечная правка
// регекса): порядок атрибутов не важен (P11); самозакрывающиеся testcase и с телом (P02/P06);
// failure/error → FAIL (P03/P04); skipped → SKIP (P05); несколько testsuite агрегируются (P12);
// XML-сущности в name раскрываются (P13); повреждённая/неизвестная структура → ошибка
// доказательства (P08); дубликат идентификатора → ошибка (P07); расхождение счётчиков
// заголовка с фактом → ошибка (P09); отсутствующий обязательный id НЕ регистрируется как
// PASS (P10 — gateRowStatus даёт NOT_RUN). Счётчик testcase честный.
// §6: полный статус PASS/FAIL/SKIP/BLOCKED_ENV/NOT_RUN — без byName.get(id)?.[0] и без
// однобуквенных сокращений.
// §7: достоверность запуска — exit code (null = ошибка/нет результата), сигнал, timeout,
// отсутствие JUnit, устаревший JUnit; нулевой код только при реальном успехе.
// §8: доступность среды — результат preflight, не подстрока URL. В тестах — контролируемый
// адаптер (§4: «Проверки A12–A14 разрешается выполнять через контролируемые тестовые
// адаптеры»); мутации БД не выполняются нигде.

import { readFileSync, statSync } from 'node:fs';

export type TestVerdict = 'PASS' | 'FAIL' | 'SKIP' | 'BLOCKED_ENV' | 'NOT_RUN';

export interface JunitCounts { pass: number; fail: number; skip: number; byName: Map<string, TestVerdict>; testcaseCount: number; headerDeclared: { tests: number; failures: number; skipped: number; assertions?: number } | null; countsMatchHeader: boolean; error: string | null; }

export const MANDATORY_IDS = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14'];

function emptyWithError(error: string | null): JunitCounts { return { pass: 0, fail: 0, skip: 0, byName: new Map(), testcaseCount: 0, headerDeclared: null, countsMatchHeader: false, error }; }

function numAttr(v: string | undefined): number { return v === undefined || v === null || v === '' ? 0 : Number(v); }

function unescapeXml(s: string): string { return String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }

function parseAttrs(tag: string): Map<string, string> {
  const m = new Map<string, string>();
  const re = /([A-Za-z_:][A-Za-z0-9_:.\-]*)\s*=\s*"([^"]*)"/g;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(tag)) !== null) m.set(mm[1], mm[2]);
  return m;
}

function extractRootTag(text: string): { tag: string; name: string; selfClosing: boolean } | null {
  let idx = text.indexOf('<testsuites');
  let name = 'testsuites';
  if (idx === -1) { idx = text.indexOf('<testsuite'); name = 'testsuite'; }
  if (idx === -1) return null;
  const gt = text.indexOf('>', idx + 1);
  if (gt === -1) return null;
  const tag = text.slice(idx, gt + 1);
  return { tag, name, selfClosing: tag.trimEnd().endsWith('/>') };
}

// §5. Разбор JUnit XML в типизированный набор результатов. Отказ при неизвестной или
// повреждённой структуре (P08), дубликате (P07), расхождении счётчиков (P09).
export function junitCounts(file: string): JunitCounts {
  const byName = new Map<string, TestVerdict>();
  const seenIds = new Set<string>();
  let pass = 0, fail = 0, skip = 0, testcaseCount = 0;
  let headerDeclared: JunitCounts['headerDeclared'] = null;
  let error: string | null = null;
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return emptyWithError('FILE_NOT_FOUND'); } // A07/P08
  if (!text.includes('<testsuites') && !text.includes('<testsuite')) return emptyWithError('UNKNOWN_STRUCTURE'); // A08

  const root = extractRootTag(text);
  if (!root) return emptyWithError('CORRUPT_XML');
  const rootAttrs = parseAttrs(root.tag);
  const hasHeader = rootAttrs.has('tests');
  if (hasHeader) {
    headerDeclared = { tests: numAttr(rootAttrs.get('tests')), failures: numAttr(rootAttrs.get('failures')), skipped: numAttr(rootAttrs.get('skipped')), assertions: rootAttrs.has('assertions') ? numAttr(rootAttrs.get('assertions')) : undefined };
  }
  if (!root.selfClosing && !text.includes('</' + root.name + '>')) error = 'CORRUPT_XML'; // P08: незакрытый корень

  let pos = 0;
  while (true) {
    const tcIdx = text.indexOf('<testcase', pos);
    if (tcIdx === -1) break;
    const gt = text.indexOf('>', tcIdx + 9);
    if (gt === -1) { error = 'CORRUPT_XML'; pos = tcIdx + 9; continue; }
    const tagText = text.slice(tcIdx, gt + 1);
    const selfClosing = tagText.trimEnd().endsWith('/>');
    const attrs = parseAttrs(tagText);
    const rawName = attrs.get('name') ?? attrs.get('classname') ?? '';
    const id = unescapeXml(rawName).split(':')[0].trim();
    if (selfClosing) {
      testcaseCount++;
      pos = gt + 1;
      record(id, 'PASS');
    } else {
      const closeIdx = text.indexOf('</testcase>', gt + 1);
      if (closeIdx === -1) { error = 'CORRUPT_XML'; pos = gt + 1; continue; } // P08: незакрытый testcase
      const body = text.slice(gt + 1, closeIdx);
      testcaseCount++;
      pos = closeIdx + '</testcase>'.length;
      let status: TestVerdict = 'PASS';
      if (body.includes('<failure') || body.includes('<error')) status = 'FAIL'; // P03/P04
      else if (body.includes('<skipped')) status = 'SKIP'; // P05
      record(id, status);
    }
  }

  const countsMatchHeader = headerDeclared !== null && headerDeclared.tests === testcaseCount && headerDeclared.failures === fail && headerDeclared.skipped === skip;
  if (headerDeclared !== null && !countsMatchHeader && error === null) error = 'HEADER_COUNT_MISMATCH'; // P09

  return { pass, fail, skip, byName, testcaseCount, headerDeclared, countsMatchHeader, error };

  function record(id: string, status: TestVerdict) {
    if (!id) return; // P10: без обязательного id не регистрируется как PASS
    if (seenIds.has(id)) error = 'DUPLICATE_ID'; // P07: дубликат — ошибка доказательства
    seenIds.add(id);
    byName.set(id, status); // дубликат: последний фактический результат побеждает (GREEN-4)
    if (status === 'FAIL') fail++; else if (status === 'SKIP') skip++; else pass++;
  }
}

// §6 Исправление 2: полный статус, без byName.get(id)?.[0] и однобуквенных сокращений.
export function gateRowStatus(byName: Map<string, TestVerdict>, id: string): TestVerdict {
  return byName.get(id) ?? 'NOT_RUN';
}

// §7 Исправление 3: достоверность запуска.
export interface RunCredibility { exitCode: number | null; signal: string | null; timedOut: boolean; hasJunit: boolean; junitNewerThanRunStart: boolean; }

export function runCredibility(r: { status: number | null; signal: string | null; error?: Error | null }, junitFile: string, runStartMs: number, minJunitBytes = 20): RunCredibility {
  const timedOut = r.signal === 'SIGTERM' || r.signal === 'SIGKILL' || (r.error != null && (r.error as any).code === 'ETIMEDOUT');
  let hasJunit = false, junitNewerThanRunStart = false;
  try {
    const st = statSync(junitFile);
    hasJunit = st.size >= minJunitBytes;
    junitNewerThanRunStart = st.mtimeMs > runStartMs; // §7: старый JUnit от другого запуска исключён
  } catch { hasJunit = false; junitNewerThanRunStart = false; }
  return { exitCode: r.status ?? null, signal: r.signal ?? null, timedOut, hasJunit, junitNewerThanRunStart };
}

// §8 Исправление 4: доступность среды решает РЕЗУЛЬТАТ preflight, не подстрока URL.
// Контролируемый адаптер для тестов A12/A13 (§4) — без сети, без pg, без мутаций.
export interface PreflightOutcome { ok: boolean; reason?: string; }

export function controlledPreflight(ok: boolean, reason?: string): PreflightOutcome { return { ok, reason }; }

export function envVerdictFromPreflight(preflight: PreflightOutcome, url: string): TestVerdict {
  const urlClaimsReachable = url.includes('5433') || url.includes('5434'); // сама строка ничего не доказывает (§8)
  if (urlClaimsReachable && !preflight.ok) return 'BLOCKED_ENV'; // URL «говорит 5433», но preflight не пройден
  return preflight.ok ? 'PASS' : 'BLOCKED_ENV';
}

// Реальный preflight контура в gate-скрипте: TCP-достижимость порта без pg-зависимости
// и без кред (явная конфигурация владельца; мутации не выполняются).
export async function preflightByTcp(url: string): Promise<PreflightOutcome> {
  try {
    const u = new URL(url);
    if (!u.hostname || !u.port) return { ok: false, reason: 'NO_DB_CONFIG: адрес контура не задан' };
    const net = await import('node:net');
    return new Promise<PreflightOutcome>((resolve) => {
      const s = net.connect(Number(u.port), u.hostname, () => { s.end(); resolve({ ok: true }); });
      s.on('error', () => resolve({ ok: false, reason: 'TCP connect не удался' }));
    });
  } catch (e) { return { ok: false, reason: (e as Error).message.split('\n')[0] }; }
}

export function redact(u: string): string { try { const x = new URL(u); if (x.password) x.password = '***'; return x.toString(); } catch { return u; } }