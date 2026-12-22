import { spawnSync } from 'node:child_process';

const cases = [
  ['pg', 'postgres://postgres:postgres@127.0.0.1:55432/vitauto_proto'],
  ['nopass', 'postgres://postgres@127.0.0.1:55432/vitauto_proto'],
];

for (const [name, url] of cases) {
  const env = { ...process.env };
  if (name === 'pg') env.PGPASSWORD = 'postgres';
  const r = spawnSync(
    'C:/Program Files/PostgreSQL 1C/18/bin/psql.exe',
    ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'vitauto_proto', '-tAc', 'SELECT 1;'],
    { env, encoding: 'utf8' },
  );
  console.log(JSON.stringify({ name, status: r.status, stdout: r.stdout, stderr: r.stderr, error: String(r.error) }));
}
