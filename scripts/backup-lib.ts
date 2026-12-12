import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { TableFingerprint } from './backup-types.ts';

// Доступ к базе для копий: адрес, слепок содержимого, итог.
//
// ГЛАВНОЕ РЕШЕНИЕ ЗДЕСЬ — ЧТО ИМЕННО СЧИТАЕТСЯ ДОКАЗАТЕЛЬСТВОМ КОПИИ.
//
// Размер файла ничего не доказывает: дамп может быть усечён и при этом весить
// правдоподобно. Число таблиц — тоже: оно не меняется. Поэтому снимается СЛЕПОК
// СОДЕРЖИМОГО каждой таблицы: контрольная сумма всех строк по порядку. Она ловит и
// пропавшие строки, и изменённые значения.
//
// И слепок снимается С БАЗЫ В МОМЕНТ КОПИИ, а не с копии: сравнение копии с самой
// собой сходится всегда — это и есть та проверка, которая ничего не проверяет.

// ПУТЬ БЕРЁТСЯ ИЗ ОКРУЖЕНИЯ, значение по умолчанию — как было на этой машине.
// Абсолютный путь делал копирование и проверку непереносимыми: на другом сервере
// PostgreSQL стоит в другом месте (находка E3 аудита).
export const PG_BIN = process.env.PG_BIN ?? 'C:\\Program Files\\PostgreSQL 1C\\18\\bin';

/** Адрес базы. ПЕРВЕНСТВО — переменная окружения DATABASE_URL (одна точка настройки; пароль только
 *  оттуда, в коде/логах/чате не живёт). `--db` переименовывает базу внутри env-URL. Затем PG-учётка
 *  (PGUSER/PGPASSWORD/PGHOST/PGPORT) — тоже явно заданная, без угадывания. Молчаливого фолбэка на
 *  прототипный кластер 5434 больше НЕТ (его и нет в контуре приёмки: [job:backup] падал именно так —
 *  строка собиралась в мёртвый 5434 при пустом env). */
export function dbUrl(name?: string): string {
  const envUrl = process.env.DATABASE_URL;
  if (envUrl) {
    try { const u = new URL(envUrl); if (name) u.pathname = `/${name}`; return u.toString(); }
    catch { throw new Error('backup: DATABASE_URL задан, но не является URL'); }
  }
  if (process.env.PGUSER && process.env.PGPASSWORD) {
    return `postgres://${process.env.PGUSER}:${process.env.PGPASSWORD}@${process.env.PGHOST ?? '127.0.0.1'}:${process.env.PGPORT ?? '5432'}/${name ?? process.env.PGDATABASE ?? 'vitauto_proto'}`;
  }
  throw new Error('backup: DATABASE_URL/PG-учётка не заданы (прототипный кластер 127.0.0.1:5434 в этом контуре недоступен; '
    + 'кластер приёмки 127.0.0.1:55432 задаёт владелец одной переменной окружения процесса; пароль в код/чат не попадает)');
}

/** Окружение с паролем: его ждут все утилиты PostgreSQL. Пароль НЕ подставляется автоматически. */
export function pgEnv(): NodeJS.ProcessEnv {
  const out = { ...process.env };
  if (!out.PGPASSWORD) delete out.PGPASSWORD;
  return out;
}

/**
 * Слепок содержимого всех таблиц схемы `public`.
 *
 * `md5(string_agg(...))` по всем строкам: считает и число, и значения. Порядок
 * задаём явно — иначе сумма «поехала» бы при том же содержимом.
 *
 * Представления пропускаем: они не данные, а запросы, и в копии их восстанавливает
 * не дамп данных.
 */
export function snapshot(url: string, env: NodeJS.ProcessEnv): TableFingerprint[] {
  const sql = `
    select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'
     order by table_name`;

  const names = execFileSync(`${PG_BIN}\\psql.exe`, [url, '-Atc', sql], { encoding: 'utf8', env })
    .split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '');

  if (!names.length) return [];
  // One statement gives every table the same PostgreSQL snapshot.
  const statements = names.map((table, index) => {
    const identifier = '"' + table.replace(/"/g, '""') + '"';
    return `select ${index} as n, count(*) as rows,
                   md5(coalesce(string_agg(t::text, chr(10) order by t::text), '')) as checksum
              from public.${identifier} t`;
  });
  const result = execFileSync(`${PG_BIN}\\psql.exe`, [url, '-XAt', '-v', 'ON_ERROR_STOP=1'], {
    env, encoding: 'utf8', input: statements.join(' union all ') + ' order by n;',
  });
  return result.trim().split(/\r?\n/).map(line => {
    const [index, rows, checksum] = line.split('|');
    return { table: names[Number(index)]!, rows: Number(rows), checksum: checksum! };
  });
}

/** Итог по таблицам: одна строка для сравнения и для описи. */
export function totals(tables: TableFingerprint[]): { rows: number; checksum: string } {
  return {
    rows: tables.reduce((s, t) => s + t.rows, 0),
    checksum: createHash('sha256')
      .update(tables.map((t) => `${t.table}:${t.rows}:${t.checksum}`).join('\n'))
      .digest('hex'),
  };
}
