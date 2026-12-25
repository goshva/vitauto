import { gunzipSync } from 'node:zlib';
import * as XLSX from '@e965/xlsx';

type Part = { code: string, analog: string, article: string, manufacturerArticle?: string, brand?: string, name?: string, weight?: string };

export async function load(path: string) {
  const bytes = await Bun.file(path).bytes();
  if (path.endsWith('.ndjson.gz')) {
    const data = new TextDecoder('utf-8', { fatal: true }).decode(gunzipSync(bytes));
    const parts: Part[] = data.trimEnd().split('\n').map(line => {
      const [code, analog,, article] = JSON.parse(line);
      return { code, analog, article: article ?? '' };
    });
    return { parts, encoding: 'UTF-8 (gzip)' };
  }
  const excel = /\.xlsx?$/i.test(path);
  let encoding = 'Excel';
  let input: string | Uint8Array = bytes;
  if (!excel) {
    encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    try {
      input = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      encoding = 'windows-1251';
      input = new TextDecoder(encoding).decode(bytes);
    }
  }
  const book = XLSX.read(input, { type: excel ? 'array' : 'string', raw: true });
  for (const sheet of book.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<string[]>(book.Sheets[sheet]!,
      { header: 1, raw: false, defval: '', blankrows: false });
    for (const [i, row] of rows.slice(0, 100).entries()) {
      const names = row.map(v => v.trim().toLowerCase().replace(/[_\s]+/g, ''));
      const [c, a, r] = [/^(код|code)$/, /^(коданалога|analogcode)$/, /^(артикул|article)$/]
        .map(re => names.findIndex(v => re.test(v))) as [number, number, number];
      if (Math.min(c, a, r) < 0) continue;
      const m = names.indexOf('артикулпроизв.');
      const b = names.indexOf('производитель'), n = names.indexOf('наименование');
      const weight = names.indexOf('вес');
      const parts = rows.slice(i + 1).map(v => ({
        weight: v[weight]?.trim(),
        brand: v[b]?.trim(), name: v[n]?.trim(),
        manufacturerArticle: v[m]?.trim(),
        code: v[c]?.trim() ?? '', analog: v[a]?.trim() ?? '', article: v[r]?.trim() ?? '',
      }));
      return { parts, encoding, sheet };
    }
  }
  throw Error('Не найдены столбцы Код, Код аналога, Артикул');
}

export function analyze(parts: Part[], limit = 100) {
  const codes = new Map<string, Part | null>();
  const groups = new Map<string, Set<string>>();
  for (const p of parts) {
    if (p.code) codes.set(p.code, codes.has(p.code) ? null : p);
  }
  for (const { code, analog } of parts) {
    if (!codes.get(code) || !analog || code === analog) continue;
    if (!groups.has(analog)) groups.set(analog, new Set());
    groups.get(analog)!.add(code);
  }
  const sample = parts.slice(0, limit);
  const stats = { invalidCode: 0, noAnalog: 0, self: 0, missing: 0, ambiguous: 0, direct: 0 };
  const articles = new Set<string>();
  const manufacturerArticles = new Set<string>();
  const groupKeys = new Set<string>();
  const format = (s: string) => s.toUpperCase().replace(/[\s.-]/g, '');
  let exact = 0, formatOnly = 0, missingManufacturerArticle = 0, sixDigits = 0;
  let crossWithoutTarget = 0, selfTargets = 0;
  let crossWithinSample = 0, targetsWithoutAnalog = 0;
  const otherCodes: string[] = [];
  const seen = new Map<string, number>();
  let emptyArticles = 0, sameArticle = 0, crossPairs = 0;
  const examples: unknown[] = [];
  for (const { code, analog, article, manufacturerArticle: ma } of sample) {
    if (/^\d{6}$/.test(code)) sixDigits++;
    else if (otherCodes.length < 10) otherCodes.push(code);
    if (analog) groupKeys.add(analog);
    if (ma) {
      manufacturerArticles.add(ma);
      if (ma === article) exact++;
      else if (format(article) && format(ma) === format(article)) formatOnly++;
    } else missingManufacturerArticle++;
    if (article) articles.add(article);
    else emptyArticles++;
    const target = codes.get(analog);
    if (!codes.get(code)) stats.invalidCode++;
    else if (!analog) stats.noAnalog++;
    else if (code === analog) stats.self++;
    else {
      if (target === undefined) stats.missing++;
      else if (!target) stats.ambiguous++;
      else {
        stats.direct++;
        if (target.analog === analog) selfTargets++;
        if (!target.analog) targetsWithoutAnalog++;
        if (article && target.article === article) sameArticle++;
      }
      // Count unordered sibling pairs touching the sample only once.
      const group = groups.get(analog)!;
      const prior = seen.get(analog) ?? 0;
      crossWithinSample += prior;
      crossPairs += group.size - 1 - prior;
      if (target === undefined) crossWithoutTarget += group.size - 1 - prior;
      seen.set(analog, prior + 1);
      if (group.size > 1 && !prior && examples.length < 3) {
        examples.push({ code, article, analog, sibling: Array.from(group).find(v => v !== code) });
      }
    }
  }
  return { total: parts.length, sampled: sample.length, stats, emptyArticles,
    sixDigits, otherCodes, groupKeys: groupKeys.size, selfTargets, targetsWithoutAnalog,
    crossWithoutTarget, crossWithinSample,
    manufacturer: sample.some(p => p.manufacturerArticle !== undefined) ? {
      distinct: manufacturerArticles.size, exact, formatOnly, missing: missingManufacturerArticle,
    } : undefined,
    distinctArticles: articles.size, sameArticle, crossPairs, examples };
}

if (import.meta.main) {
  const [, , path, count = '100'] = Bun.argv;
  if (!path || !Number.isSafeInteger(+count) || +count < 1)
    throw Error('bun scripts/analyze-ca.ts <файл> [число записей]');
  const { parts, ...meta } = await load(path);
  console.log(JSON.stringify({ path, ...meta, ...analyze(parts, +count),
    full: parts.length > +count ? analyze(parts, parts.length) : undefined }, null, 2));
}
