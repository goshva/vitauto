import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Реестр фикстур (GATE 1/4): единственный источник фактических соответствий — текст db/seed/nodes.sql
// (id вытаскиваются из строк INSERT таблиц line/customer_order/line_fact/line_mark, без «смещений
// диапазона»). db/seed-arm-plan.ts источником бизнес-семантики не является (GATE 4).

export interface SourceReference { kind: string; id: string; label?: string }

export interface FixtureRecord {
  process_id: string; step_id: string; node_id: string; source_file: string;
  source_line_id: string; source_customer_order_id: string; source_customer_order_number: string;
  source_fact_id: string; source_status: string; source_operation: string;
  source_references: SourceReference[]; primary_or_additional: 'primary' | 'additional';
  source_hash: string; target_line_id: string; target_customer_order_id: string; target_fact_id: string;
}

export interface FixtureRegistry {
  meta: { source_file: string; process_map_file: string; generated_by: string; deterministic: true };
  aggregates: {
    processes_total: number; steps_total: number; source_rows: number; primary_rows: number; additional_rows: number;
    unique_source_line_ids: number; unique_target_line_ids: number; unique_source_fact_ids: number;
    distinct_statuses: string[]; distinct_operations: string[];
    order_links_valid: boolean; fact_links_valid: boolean; status_parity: boolean; operation_parity: boolean;
    status_mismatch_count: number; status_mismatches: string[];
    problems: string[];
  };
  records: FixtureRecord[];
}

export interface InsertRow { table: string; columns: string[]; values: string[] }

export function splitValues(text: string): string[] {
  const out: string[] = [];
  let cur = '', inQ = false;
  for (const ch of text) { if (ch === "'") { inQ = !inQ; cur += ch; continue; } if (ch === ',' && !inQ) { out.push(cur.trim()); cur = ''; continue; } cur += ch; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function parseInsertLine(line: string): InsertRow | null {
  const m = line.match(/^\s*insert\s+into\s+(\w+)\s*\(([^)]*)\)\s*values\s*\(([\s\S]*)\)\s*(on\s+conflict[^;]*)?;?\s*$/i);
  if (!m) return null;
  const g = (i: number): string => (m[i] ?? '') as string;
  return { table: g(1).toLowerCase(), columns: g(2).split(',').map((s) => s.trim()).filter(Boolean), values: splitValues(g(3)) };
}

export function colOf(row: InsertRow, name: string): string {
  const idx = row.columns.indexOf(name);
  if (idx < 0) return '';
  const v = (row.values as readonly string[])[idx];
  const raw = typeof v === 'string' ? v : '';
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    const inner = raw.slice(1, -1);
    if (!inner.includes("'")) return inner;
  }
  return raw;
}

export function uuidLike(id: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id); }

export function loadProcessMap(text: string): Map<string, { step: number; status: string; title: string; nodes: string[] }> {
  const map = new Map<string, { step: number; status: string; title: string; nodes: string[] }>();
  let pm: any;
  try { pm = JSON.parse(text); } catch { return map; }
  for (const s of pm.scenarios ?? []) for (const st of s.steps ?? []) map.set(`${s.id}::${st.n}`, { step: st.n, status: st.status ?? '', title: (st.titles ?? [])[0] ?? '', nodes: st.nodes ?? [] });
  return map;
}

const NODE_RE = /узел\s+(.+)$/;
const stepRawKey = (processId: string, stepNum: number | string): string => `${processId}::${stepNum}`;
const stepDisplayId = (processId: string, stepNum: number): string => `${processId}::STEP-${String(stepNum).padStart(3,'0')}`;

function rowsOfTable(text: string, table: string, withProcessId: boolean | undefined): InsertRow[] {
  const out: InsertRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const r = parseInsertLine(line);
    if (!r || r.table !== table) continue;
    if (withProcessId !== undefined && r.columns.includes('process_id') !== withProcessId) continue;
    out.push(r);
  }
  return out;
}

interface OrderInfo { number: string; counterparty_id: string; organization_id: string }
const idsOfOrder = (o: OrderInfo | undefined): [string, string] => o ? [o.counterparty_id, o.organization_id] : ['', ''];

export function buildFixtureRegistry(nodesSqlText: string, processMapText: string, sourceFile = 'db/seed/nodes.sql'): FixtureRegistry {
  const lineRows = rowsOfTable(nodesSqlText, 'line', true);
  const orderRows = rowsOfTable(nodesSqlText, 'customer_order', undefined);
  const factRows = rowsOfTable(nodesSqlText, 'line_fact', undefined);

  const ordersById = new Map<string, OrderInfo>();
  for (const r of orderRows) ordersById.set(colOf(r, 'id'), { number: colOf(r, 'number'), counterparty_id: colOf(r, 'counterparty_id'), organization_id: colOf(r, 'organization_id') });
  const factIds = new Set<string>(factRows.map((r) => colOf(r, 'id')));
  const pm = loadProcessMap(processMapText);

  const problems: string[] = [];
  const records: FixtureRecord[] = [];
  const byStep = new Map<string, FixtureRecord[]>();

  for (const r of lineRows) {
    const recId = colOf(r, 'id');
    const processId = colOf(r, 'process_id');
    const stepNum = Number(colOf(r, 'process_step'));
    const stepKey = stepRawKey(processId, stepNum);
    const stepId = stepDisplayId(processId, stepNum);
    const step = pm.get(stepKey);
    const comment = colOf(r, 'comment');
    const nodeM = comment.match(NODE_RE);
    const nodeId = nodeM ? String(nodeM[1] ?? '') : '';
    if (!step) problems.push(`строка ${recId}: шаг ${stepId} отсутствует в process-map.json`);
    if (!nodeId) problems.push(`строка ${recId}: узел не извлечён из комментария`);
    const orderId = colOf(r, 'customer_order_id');
    const order = ordersById.get(orderId);
    const number = order ? order.number : '';
    const expectedNumber = `ПРОВ-${processId}-${stepNum}`;
    if (order && order.number !== expectedNumber) problems.push(`заказ ${orderId} имеет номер ${order.number}, ожидается ${expectedNumber}`);
    if (!factIds.has(recId)) problems.push(`строка ${recId}: отсутствует line_fact с тем же id`);
    const refs: SourceReference[] = [
      { kind: 'customer_order', id: orderId, label: number },
      { kind: 'nomenclature', id: colOf(r, 'nomenclature_id') },
      { kind: 'customer', id: colOf(r, 'customer_id') },
      { kind: 'contract', id: colOf(r, 'contract_id') },
    ];
    if (order) {
      const c = idsOfOrder(order);
      refs.push({ kind: 'counterparty', id: c[0] }, { kind: 'organization', id: c[1] });
    }
    const rec: FixtureRecord = {
      process_id: processId, step_id: stepId, node_id: nodeId, source_file: sourceFile,
      source_line_id: recId, source_customer_order_id: orderId, source_customer_order_number: number, source_fact_id: recId,
      source_status: colOf(r, 'status'), source_operation: colOf(r, 'operation'), source_references: refs, primary_or_additional: 'primary',
      source_hash: '', target_line_id: '', target_customer_order_id: '', target_fact_id: '',
    };
    records.push(rec);
    const arr = byStep.get(stepId) ?? [];
    arr.push(rec);
    byStep.set(stepId, arr);
  }

  for (const arr of byStep.values()) {
    const sorted = [...arr].sort((a, b) => (a.source_line_id < b.source_line_id ? -1 : a.source_line_id > b.source_line_id ? 1 : 0));
    if (sorted[0]) sorted[0]!.primary_or_additional = 'primary';
    for (let i = 1; i < sorted.length; i++) if (sorted[i]) sorted[i]!.primary_or_additional = 'additional';
  }

  const statuses = [...new Set(records.map((r) => r.source_status))].sort();
  const operations = [...new Set(records.map((r) => r.source_operation))].sort();
  const statusMismatches: string[] = [];
  const statusParity = records.every((r) => {
    const m = r.step_id.match(/^(.+)::STEP-(\d+)$/);
    const rawKey = m ? `${m[1]}::${Number(m[2])}` : r.step_id;
    const st = pm.get(rawKey);
    const ok = !!st && st.status === r.source_status;
    if (!ok) statusMismatches.push(`${r.step_id}: строка=${r.source_status}, модель=${st?.status ?? '<нет>'} (узел ${r.node_id})`);
    return ok;
  });
  const distinctSteps = new Set(records.map((r) => r.step_id));
  if (distinctSteps.size !== 131) problems.push(`уникальных шагов в реестре ${distinctSteps.size}, ожидалось 131`);

  return {
    meta: { source_file: sourceFile, process_map_file: 'db/process-map.json', generated_by: 'db/seed-arm/registry.ts', deterministic: true },
    aggregates: {
      processes_total: new Set(records.map((r) => r.process_id)).size, steps_total: distinctSteps.size, source_rows: records.length,
      primary_rows: records.filter((r) => r.primary_or_additional === 'primary').length,
      additional_rows: records.filter((r) => r.primary_or_additional === 'additional').length,
      unique_source_line_ids: new Set(records.map((r) => r.source_line_id)).size, unique_target_line_ids: 0, unique_source_fact_ids: factIds.size,
      distinct_statuses: statuses, distinct_operations: operations,
      order_links_valid: !problems.some((p) => p.includes('номер') || p.includes('заказ')),
      fact_links_valid: !problems.some((p) => p.includes('line_fact') || p.includes('line_mark')),
      status_parity: statusParity && pm.size === 131 && distinctSteps.size === pm.size,
      operation_parity: operations.length === 1 && operations[0] === 'sale',
      status_mismatch_count: statusMismatches.length, status_mismatches: statusMismatches,
      problems,
    }, records,
  };
}

export const NAMESPACE_UUID = (() => {
  const hex = createHash('sha256').update('vitauto: canonical ARM fixture reuse: namespace', 'utf8').digest('hex').slice(0, 32);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20,32)}`;
})();

export function uuidV5(namespace: string, name: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const payload = Buffer.concat([ns, Buffer.from(name, 'utf8')]);
  const h = createHash('sha1').update(payload).digest('hex').slice(0, 32);
  const timeHi = (parseInt(h.slice(12, 16), 16) & 0x0fff) | 0x5000;
  const clock = (parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80;
  return `${h.slice(0,8)}-${h.slice(8,12)}-${timeHi.toString(16).padStart(4,'0')}-${clock.toString(16).padStart(2,'0')}${h.slice(18,20)}-${h.slice(20,32)}`;
}

export function mapSourceId(kind: string, sourceId: string): string { return uuidV5(NAMESPACE_UUID, `${kind}:${sourceId}`); }

export function computeRegistryTargets(reg: FixtureRegistry): FixtureRegistry {
  const out: FixtureRecord[] = [];
  for (const r of reg.records) {
    const canon = [r.process_id, r.step_id, r.node_id, r.source_line_id, r.source_customer_order_id, r.source_fact_id, r.source_operation, r.source_status, r.source_references.map((x) => `${x.kind}:${x.id}`).join(';')].join('|');
    const targetLine = mapSourceId('line', r.source_line_id);
    const rec: FixtureRecord = { ...r, source_hash: createHash('sha256').update(canon, 'utf8').digest('hex'),
      target_line_id: targetLine, target_customer_order_id: mapSourceId('customer_order', r.source_customer_order_id), target_fact_id: targetLine };
    out.push(rec);
  }
  const problems = [...reg.aggregates.problems];
  const uniqueSource = new Set(out.map((r) => r.source_line_id));
  const uniqueTarget = new Set(out.map((r) => r.target_line_id));
  if (uniqueSource.size !== out.length) problems.push(`дубликаты source_line_id: ${out.length - uniqueSource.size}`);
  if (uniqueTarget.size !== out.length) problems.push(`дубликаты target_line_id: ${out.length - uniqueTarget.size}`);
  const cross = [...uniqueSource].filter((s) => uniqueTarget.has(s));
  if (cross.length) problems.push(`пересечение source/target пространств: ${cross.length} id`);
  const demoInId = out.filter((r) => /DEMO\|/i.test(r.target_line_id) || /DEMO\|/i.test(r.target_customer_order_id) || /DEMO\|/i.test(r.target_fact_id));
  if (demoInId.length) problems.push(`DEMO| в значении UUID запрещено (GATE 3): ${demoInId.length}`);
  return { ...reg, records: out, aggregates: { ...reg.aggregates, unique_source_line_ids: uniqueSource.size, unique_target_line_ids: uniqueTarget.size, problems: [...new Set(problems)] } };
}

export function loadRegistryFromDisk(root: string): FixtureRegistry {
  const nodesText = readFileSync(resolve(root, 'db/seed/nodes.sql'), 'utf8');
  const mapText = readFileSync(resolve(root, 'db/process-map.json'), 'utf8');
  return computeRegistryTargets(buildFixtureRegistry(nodesText, mapText));
}