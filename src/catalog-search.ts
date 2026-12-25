import { pool } from './db.ts';
import { comparableWords } from './domain/matching.ts';

interface CatalogPart { id: string; name: string; article: string | null }

// Экранируем метасимволы LIKE: артикулы могут содержать подчёркивания и проценты.
const literal = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export async function searchParts(query: string) {
  const term = literal(query.toLowerCase());
  const result = await pool.query<CatalogPart>(
    `with candidates as materialized (
       select id, name, article, brand_id, code as internal_code, catalog_fold(name) as title, catalog_fold(article) as code from nomenclature
      where deleted_at is null and not inactive and kind='good' and (catalog_key(article) like catalog_key($1) or catalog_key(name) like catalog_key($1))
    )
    select id, name, article, internal_code as code,
      (select b.name from brand b where b.id=candidates.brand_id and b.deleted_at is null) brand
      from candidates where candidates.code like $1 or title like $1
      order by (candidates.code like $2) desc nulls last, (title like $2) desc,
               (candidates.code like $3 or title like $3) desc nulls last, name, id
      limit 30`, ['%' + term + '%', term, term + '%']);
  return result.rows;
}

export async function matchCandidates(name: string, article: string | null, brands: string[]) {
  const words = [...new Set(comparableWords(name, brands))];
  if (!words.length) return [];
  const patterns = words.map(word => '%' + literal(word) + '%');
  const head = '%' + literal(words[0]!.slice(0, 4)) + '%';
  // Совпадения по артикулу и началу главного слова всегда выше остальных.
  // Не сканируем весь каталог по коротким словам вроде «1» и «07»,
  // если первая сотня кандидатов уже набрана.
  const result = await pool.query<CatalogPart>(
    `select id, name, article from nomenclature
      where deleted_at is null and not inactive and kind='good' and stock_enabled and ((catalog_key(name) like catalog_key($1) and catalog_fold(name) like $1) or article = $3)
      order by (catalog_fold(name) like $4) desc, coalesce(article = $3,false) desc,
               (catalog_fold(name) like all($2)) desc, (catalog_fold(name) like $1) desc, length(name), name, id
      limit 100`, [head, patterns, article, literal(name.toLowerCase())]);
  // Не расширяем поиск по отдельным цифрам и коротким суффиксам модели.
  const additional = patterns.slice(1).filter(pattern => pattern.length >= 5);
  if (result.rows.length === 100 || !additional.length) return result.rows;
  const extra = await pool.query<CatalogPart>(
    `select id, name, article from nomenclature
      where deleted_at is null and not inactive and kind='good' and stock_enabled and catalog_key(name) like any(array(select catalog_key(word) from unnest($2::text[]) word))
        and catalog_fold(name) not like $1 and catalog_fold(name) like any($2)
        and ($3::text is null or article is distinct from $3)
      order by length(name), name, id limit $4`,
    [head, additional, article, 100 - result.rows.length]);
  return result.rows.concat(extra.rows);
}
