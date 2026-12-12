import { pool } from './db.ts';
import { comparableWords } from './domain/matching.ts';

interface CatalogPart { id: string; name: string; article: string | null }

// Экранируем метасимволы LIKE: артикулы могут содержать подчёркивания и проценты.
const literal = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export async function searchParts(query: string) {
  const term = literal(query);
  const result = await pool.query<CatalogPart>(
    `select id, name, article from nomenclature
      where deleted_at is null and (article ilike $1 or name ilike $1)
      order by (article ilike $2) desc nulls last, (name ilike $2) desc,
               (article ilike $3 or name ilike $3) desc nulls last, name, id
      limit 30`, ['%' + term + '%', term, term + '%']);
  return result.rows;
}

export async function matchCandidates(name: string, article: string | null, brands: string[]) {
  const words = [...new Set(comparableWords(name, brands))];
  if (!words.length) return [];
  const patterns = words.map(word => '%' + literal(word) + '%');
  const head = '%' + literal(words[0]!.slice(0, 4)) + '%';
  const result = await pool.query<CatalogPart>(
    `select id, name, article from nomenclature
      where deleted_at is null and (name ilike $1 or name ilike any($2) or article = $3)
      order by (name ilike $4) desc, (article = $3) desc nulls last,
               (name ilike all($2)) desc, (name ilike $1) desc, length(name), name, id
      limit 100`, [head, patterns, article, literal(name)]);
  return result.rows;
}
