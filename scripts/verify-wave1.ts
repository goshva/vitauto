import {Pool} from 'pg';
import {DATABASE_URL} from '../src/db.ts';
import {resolve} from 'node:path';
import {randomInt} from 'node:crypto';

// Dedicated local database: never run the scenario against an existing application.
const url=new URL(DATABASE_URL);
if(url.hostname!=='127.0.0.1') throw Error('Для E01 требуется локальный PostgreSQL.');
const admin=new Pool({connectionString:url.href});
const name='w1verify_'+Date.now()+randomInt(10000);
url.pathname='/'+name;
const socket=Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('')});
const port=String(socket.port);
socket.stop(true);
const env={...Bun.env,DATABASE_URL:url.href,PORT:port,PROTO_PORT:port,
  VITAUTO_BACKUP_DIR:resolve('.tmp',name+'-backups'),CI:'1',SKIP_GLOBAL_SETUP_SEED:'1',VITAUTO_E01:'1'};
async function run(cmd:string[]){
  const p=Bun.spawn(cmd,{env,stdout:'inherit',stderr:'inherit'});
  if(await p.exited)throw Error('Не пройдено: '+cmd.slice(0,3).join(' '));
}
await admin.query('create database '+name);
try {
  const check=new Pool({connectionString:url.href});
  try {
    if((await check.query('select current_database() as db')).rows[0].db!==name)
      throw Error('Неверная база проверки E01');
  } finally {await check.end();}
  await run(['bun','run','db/migrate.ts']);
  if(Bun.argv.includes('--both')){
    await run(['bun','run','typecheck']);
    await run(['bun','run','test:unit']);
    const suites=`doc-authors refusal-delete refusal-order order-deletion lines-bulk
      stock-contour zone-tasks r1-selection-isolation orders matching
      purchase receipts shipments roles mixed-route
      wave1-invariants supply-options six-zones line-receipt line-shipment
      picking card-purchase returns returns-find zones
      line-tasks seed-transfers wave2-movements wave2-operations`.split(/\s+/);
    await run(['bun','test',...suites.map(s=>'./tests/integration/'+s+'.test.ts'),'--parallel=1','--timeout=300000']);
    // Browser checks need their own clean database after the integration fixtures.
    await run(['bun','scripts/verify-wave1.ts']);
  } else {
    await run(['bun','-e',"import {seedRefs} from './db/seed';import {pool} from './src/db';await seedRefs();await pool.end()"]);
    await run(['node',resolve('node_modules/@playwright/test/cli.js'),'test','wave1-chain.spec.ts',
      '--retries=0','--workers=1','--reporter=list','--output=.tmp/'+name]);
  }
} finally {
  await admin.query('drop database '+name);
  await admin.end();
}
