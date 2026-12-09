// Категоризация существующих сидов (GATE 2/4). Только чтение текста SQL-файлов и разбор
// INSERT-строк: исходные файлы целиком НЕ выполняются, содержащиеся DELETE и ON CONFLICT DO UPDATE
// в новый механизм не переносятся (emit — только ON CONFLICT DO NOTHING + предварительное
// сравнение содержимого, GATE 6). Существующие seed-файлы регрессионных тестов не изменяются.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { parseInsertLine, type InsertRow } from './registry.ts';

export type Category = 'catalogs' | 'customer_orders' | 'lines' | 'facts' | 'nomenclature' | 'documents' | 'stock_moves' | 'linked';

const CATALOG_TABLES = new Set(['brand','car','car_attribute','batch','counterparty','contract','department','employee','maintenance_rule','nomenclature','organization','payment_form','service_kind','storage_cell','supplier_offer','unit','warehouse','warehouse_zone']);
const CUSTOMER_ORDER_TABLES = new Set(['customer_order']);
const LINE_TABLES = new Set(['line']);
const FACT_TABLES = new Set(['line_fact']);
const NOMENCLATURE_TABLES = new Set(['nomenclature']);
const DOCUMENT_TABLES = new Set(['supplier_order','receipt','shipment','return_order','work_order','invoice','notice']);
const STOCK_MOVE_TABLES = new Set(['stock_move']);

export interface CategoryRow { table: string; values: string[]; source_file: string }
export type CategoryMap = Record<Category, CategoryRow[]>;

export function categorizeRow(table: string, values: string[], sourceFile: string, into: CategoryMap): void {
  const cat: Category =
    CATALOG_TABLES.has(table) ? 'catalogs'
    : CUSTOMER_ORDER_TABLES.has(table) ? 'customer_orders'
    : LINE_TABLES.has(table) ? 'lines'
    : FACT_TABLES.has(table) ? 'facts'
    : NOMENCLATURE_TABLES.has(table) ? 'nomenclature'
    : DOCUMENT_TABLES.has(table) ? 'documents'
    : STOCK_MOVE_TABLES.has(table) ? 'stock_moves'
    : 'linked';
  into[cat].push({ table, values, source_file: sourceFile });
}

export function parseSeedFile(text: string): InsertRow[] {
  const rows: InsertRow[] = [];
  for (const line of text.split(/\r?\n/)) { const r = parseInsertLine(line); if (r) rows.push(r); }
  return rows;
}

export interface SeedDirSummary {
  files: string[];
  byCategory: Record<Category, number>;
  tableCounts: Record<string, number>;
  byFile: Record<string, Record<string, number>>;
}

export function summarizeSeedDir(root: string): SeedDirSummary {
  const dir = resolve(root, 'db/seed');
  const files: string[] = [];
  const collected: Array<{ file: string; rows: InsertRow[] }> = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = resolve(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.sql')) {
        const rel = p.replace(root + sep, '').replace(/\\/g, '/');
        files.push(rel);
        collected.push({ file: rel, rows: parseSeedFile(readFileSync(p, 'utf8')) });
      }
    }
  };
  walk(dir);

  const byCategory: Record<Category, number> = { catalogs: 0, customer_orders: 0, lines: 0, facts: 0, nomenclature: 0, documents: 0, stock_moves: 0, linked: 0 };
  const tableCounts: Record<string, number> = {};
  const byFile: Record<string, Record<string, number>> = {};
  for (const c of collected) {
    const cats: CategoryMap = { catalogs: [], customer_orders: [], lines: [], facts: [], nomenclature: [], documents: [], stock_moves: [], linked: [] };
    for (const r of c.rows) categorizeRow(r.table, r.values, c.file, cats);
    for (const k of Object.keys(cats) as Category[]) byCategory[k] += cats[k].length;
    const fc: Record<string, number> = {};
    for (const row of c.rows) { tableCounts[row.table] = (tableCounts[row.table] || 0) + 1; fc[row.table] = (fc[row.table] || 0) + 1; }
    byFile[c.file] = fc;
  }
  return { files, byCategory, tableCounts, byFile };
}