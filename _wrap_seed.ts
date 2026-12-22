import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const r = spawnSync(
  'C:/Users/User02/AppData/Roaming/npm/node_modules/bun/bin/bun.exe',
  ['run', 'db/seed.ts', '--all'],
  { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:55432/vitauto_proto' } },
);
writeFileSync(
  '_t_wrap.txt',
  JSON.stringify({ status: r.status, error: String(r.error), stdout: r.stdout, stderr: r.stderr }, null, 2),
);
console.log('done', r.status);
