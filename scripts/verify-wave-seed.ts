import {Pool} from 'pg';
import {DATABASE_URL} from '../src/db.ts';
import {randomInt} from 'node:crypto';

// Сценарии меняют документы только в новой временной базе.
const url=new URL(DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.search)throw Error('Нужен локальный PostgreSQL.');
const admin=new Pool({connectionString:url.href});
const name='wavecheck_'+Date.now()+randomInt(100000);
url.pathname='/'+name;
const run=async(...args:string[])=>{
  const child=Bun.spawn(['bun',...args],{env:{...Bun.env,DATABASE_URL:url.href},stdout:'inherit',stderr:'inherit'});
  if(await child.exited)throw Error('Ошибка проверки '+args[0]);
};
await admin.query('create database '+name);
try{
  await run('db/migrate.ts');
  await run('-e',"import {seedRefs} from './db/seed';import {pool} from './src/db';await seedRefs();await pool.end()");
  await run('db/seed-waves.ts');
  await run('db/verify-waves.ts');
  await run('scripts/wave-seed-actions.ts');
}finally{
  await admin.query('drop database '+name);
  await admin.end();
}
