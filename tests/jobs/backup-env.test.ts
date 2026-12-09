import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dbUrl as backupDbUrl } from '../../scripts/backup-lib.ts';

function runBackup(env: Record<string, string | undefined>, args: string[] = []): { code: number; stderr: string } {
  const bunExe: string = process.execPath.endsWith('bun.exe') ? process.execPath : (process.execPath.includes('bun\\bin') ? process.execPath : join(tmpdir(), 'bun.exe'));
  const dir = mkdtempSync(join(tmpdir(), 'bk-probe-'));
  const clean: Record<string, string> = { PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '', TEMP: process.env.TEMP ?? '', TMPDIR: process.env.TMPDIR ?? '' };
  for (const [k, v] of Object.entries(env)) { if (v !== undefined) clean[k] = v; }
  try {
    execFileSync(bunExe, ['run', 'scripts/backup.ts', '--dir', dir, '--keep', '1', ...args], {
      encoding: 'utf8', env: clean, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stderr: '' };
  } catch (e: unknown) {
    const err = e as { status?: number; stderr?: string; output?: string };
    const stderr = typeof err.stderr === 'string' ? err.stderr : (typeof err.output === 'string' ? err.output : '');
    return { code: err.status ?? 1, stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Gate I — fail-fast и передача DATABASE_URL', () => {
  test('без DATABASE_URL/PG-учётки dbUrl НЕ собирает молча 5434: бросает ДО pg_dump (fail-fast; причина [job:backup])', () => {
    const saved = { DATABASE_URL: process.env.DATABASE_URL, PGUSER: process.env.PGUSER, PGPASSWORD: process.env.PGPASSWORD, PGHOST: process.env.PGHOST, PGPORT: process.env.PGPORT };
    for (const k of Object.keys(saved)) delete process.env[k];
    try {
      expect(() => backupDbUrl('vitauto_proto')).toThrow();
      const msg = (() => { try { backupDbUrl('vitauto_proto'); return ''; } catch (e) { return String(e); } })();
      expect(msg).toContain('DATABASE_URL');
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v !== undefined) process.env[k] = v; else delete process.env[k]; }
    }
    // fail-fast доказан поведением (бросок до pg_dump). Прототипный умолчальный АДРЕС (не объяснение в
    // комментарии) больше не собирается: в backup-lib.ts не осталось шаблона postgres://…127.0.0.1:5434/.
    expect(require('node:fs').readFileSync('scripts/backup-lib.ts', 'utf8')).not.toMatch(/postgres:\/\/[^@]*@127\.0\.0\.1:5434\//);
  });

  test('с DATABASE_URL (заполнитель, кластер не на этом порту) отказ происходит в pg_dump (ненулевой), а не exit 2: precedence дошла до pg_dump', () => {
    const r = runBackup(
      { DATABASE_URL: 'postgres://u:p@127.0.0.1:9/ui02r5_isolated_ui02r5', PGPASSWORD: undefined, PATH: process.env.PATH },
      [],
    );
    expect(r.code).not.toBe(2);
    expect(r.code).not.toBe(0);
  });

  test('jobs-backup не подставляет пароль postgres по умолчанию', () => {
    const src = require('node:fs').readFileSync('src/jobs-backup.ts', 'utf8');
    expect(src).not.toContain("PGPASSWORD: process.env.PGPASSWORD ?? 'postgres'");
    expect(src).not.toContain("?? 'postgres'");
  });
});