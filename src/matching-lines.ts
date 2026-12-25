import { matchCandidates } from './catalog-search.ts';
import { pool } from './db.ts';
import { suggest, type Suggestion } from './domain/matching.ts';

// Живое подключение алгоритма похожести к экрану (п. 2).
//
// ПОЧЕМУ ОТДЕЛЬНЫМ МОДУЛЕМ. `unidentified-ui.ts` уже держит экран и привязку, и добавление
// поиска похожих вместе с пакетным разбором перевело бы его за предел 200 строк из §12.
// Здесь — только то, что связывает БАЗУ и чистый счётчик из `domain/matching.ts`.
//
// ЧТО ЗНАЧИТ «ПОХОЖЕ» ЗДЕСЬ. Сравниваем то, КАК НАПИСАЛ КЛИЕНТ (`line_fact.fact_name`),
// с названиями справочника. Артикул тоже смотрим — но лишь как способ показать его рядом:
// у клиента артикул свой, и совпадает он далеко не всегда.

/** Одна позиция с предложениями. */
export interface LineMatches {
  lineId: string;
  /** Как написал клиент. Пусто — писать нечего, сопоставлять не с чем. */
  written: string;
  /** Артикул от клиента — показывается рядом, в сравнении не участвует. */
  article: string | null;
  /** Заголовок позиции для экрана: то, что видит оператор. */
  title: string;
  suggestions: Suggestion[];
  /** Полоса лучшего предложения. */
  band: 'auto' | 'choose' | 'none';
}

/** Справочник и бренды: одинаковы для всех строк, читаются один раз. */
/** Строки, ждущие опознания, вместе с предложениями по каждой. */
export async function matchesForUnidentified(
  lines: { id: string; factName: string | null; factArticle: string | null }[],
): Promise<LineMatches[]> {
  if (!lines.length) return [];
  const result = await pool.query<{ name: string }>('select name from brand where deleted_at is null and not inactive');
  const brands = result.rows.map(row => row.name);
  // Точные названия из прайса получаем одним запросом по обычному индексу.
  // При совпадении оценка и так максимальна, все одноимённые артикулы остаются на выбор.
  const names = [...new Set(lines.map(l => l.factName?.trim()).filter((n): n is string => !!n))];
  type Part = { id: string; name: string; article: string | null };
  const exact = new Map<string, Part[]>();
  if (names.length) {
    const { rows } = await pool.query<Part>(
      'select id, name, article from nomenclature where deleted_at is null and not inactive and stock_enabled and name = any($1::text[]) order by id',
      [names]);
    for (const part of rows) {
      const group = exact.get(part.name) ?? [];
      group.push(part);
      exact.set(part.name, group);
    }
  }
  const items: LineMatches[] = [];
  const cache = new Map<string, Suggestion[]>();
  for (const l of lines) {
    const written = (l.factName ?? '').trim();
    // Пустое написание — не «не найдено», а «нечего сопоставлять»: подсказывать тут
    // нечем, и показывать полосу `none` с чужими словами было бы обманом.
    const key = JSON.stringify([written, l.factArticle]);
    let suggestions = cache.get(key);
    if (!suggestions) {
      const same = exact.get(written);
      const candidates = same ? [...same].sort((a,b) =>
        Number(b.article === l.factArticle) - Number(a.article === l.factArticle))
        : written ? await matchCandidates(written, l.factArticle, brands) : [];
      suggestions = suggest(written, candidates, { brands, limit: 5 });
      cache.set(key, suggestions);
    }
    items.push({
      lineId: l.id,
      written,
      article: l.factArticle,
      title: written || 'без названия',
      suggestions,
      band: suggestions[0]?.band ?? 'none',
    });
  }
  return items;
}

/** Сколько в каждой полосе — для сводки и для пакетного разбора. */
export function bandCounts(items: LineMatches[]): { auto: number; choose: number; none: number } {
  const counts = { auto: 0, choose: 0, none: 0 };
  for (const m of items) counts[m.band]++;
  return counts;
}
