import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

// Подготовка базы перед e2e: справочники + все сиды процессов. Всегда идемпотентно.
//
// Почему `bun run db/seed.ts --all` отдельным процессом, а не импортом: e2e
// выполняется транспайлером Playwright (Node), а `db/seed.ts` рассчитан на Bun —
// импорт тащил бы Bun-специфику в Node. Отдельный процесс даёт ту же базу.
//
// Путь к `bun` ищется явно: в PATH лежит `bun.ps1` (npm-обёртка), которую
// `execFileSync` НЕ запускает — падает «spawnSync bun ENOENT». Сам `.exe` рядом.

function bunPath(): string {
  const candidates = [
    process.env.BUN_PATH,
    process.env.APPDATA ? join(process.env.APPDATA, 'npm/node_modules/bun/bin/bun.exe') : undefined,
    'bun',
  ].filter((p): p is string => Boolean(p));
  for (const c of candidates) if (c === 'bun' || existsSync(c)) return c;
  return 'bun';
}

function log(tag: string, data: string): void {
  const dir = join(process.cwd(), 'e2e');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, '.api-start.log'), `[${tag}] ${new Date().toISOString()} ${data}\n`);
}

// Playwright webServer owns the single server and its lifetime.
export default async function globalSetup(): Promise<void> {
  // Сид повторяем ТОЛЬКО если не пропущен флагом (локальный прогон после ручного сида).
  // НЕЛЬЗЯ убирать сид совсем: чистый прогон Playwright без него упадёт на пустой базе.
  if (process.env.SKIP_GLOBAL_SETUP_SEED !== '1') {
    execFileSync(bunPath(), ['run', 'db/seed.ts', '--all'], { cwd: process.cwd(), stdio: 'inherit', env: { ...process.env } });
  } else {
    log('seed', 'пропущен флагом SKIP_GLOBAL_SETUP_SEED=1 (база уже сидирована)');
  }

}
