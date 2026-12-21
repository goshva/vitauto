import {pool,DATABASE_URL} from '../src/db.ts';

// Изменяющие проверки исполняются в новой базе, без сброса текущего стенда.
const name='test_grid_'+crypto.randomUUID().replaceAll('-','');
const url=new URL(DATABASE_URL);
url.pathname='/'+name;
async function run(...args:string[]) {
  const child=Bun.spawn(['bun',...args],{
    env:{...process.env,DATABASE_URL:url.href},stdout:'inherit',stderr:'inherit',
  });
  if (await child.exited!==0) throw Error('Ошибка выполнения '+args.join(' '));
}
try {
  await pool.query('create database '+name);
  try {
    await run('run','db:migrate');
    await run('run','db:seed');
    await run('run','db:seed:check');
    await run('scripts/check-grid-steps.ts');
  } finally {
    await pool.query('drop database '+name);
  }
} finally { await pool.end(); }
