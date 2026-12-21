import {Pool} from 'pg';
import {DATABASE_URL} from '../src/db.ts';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';

const fresh=Bun.argv.includes('--fresh');
const scenarios=Bun.argv.slice(2).filter(x=>x!=='--fresh');
if(scenarios.some(x=>!/^([1-9]|1[0-9])$/.test(x)))throw Error('Номер сценария должен быть от 1 до 19.');
const url=new URL(DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.search)throw Error('Нужен локальный PostgreSQL');
const admin=new Pool({connectionString:url.href});
const name='waveui_'+Date.now()+randomInt(10000);
const dir=mkdtempSync(join(tmpdir(),'vitauto-waveui-'));
const dump=join(dir,'copy.dump');
const socket=Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('')});
const port=String(socket.port);
socket.stop(true);
const check=new URL(url);
check.pathname='/'+name;
const env={...Bun.env,DATABASE_URL:check.href,PORT:port,PROTO_PORT:port,PROTO_TEST_HOOKS:'0',VITAUTO_BACKUP_DIR:join(dir,'backups')};
const run=async(cmd:string[],extra={})=>{
  const child=Bun.spawn(cmd,{env:{...env,...extra},stdout:'inherit',stderr:'inherit'});
  if(await child.exited)throw Error('Ошибка запуска '+cmd[0]);
};
try{
  const bin=(await admin.query("select setting from pg_config where name='BINDIR'")).rows[0].setting;
  const pg={PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGHOST:url.hostname,PGPORT:url.port||'5432'};
  const tool=(name:string)=>join(bin,name+(process.platform==='win32'?'.exe':''));
  if(!fresh)await run([tool('pg_dump'),'--no-password','-Fc','-f',dump,url.pathname.slice(1)],pg);
  await admin.query('create database '+name+' template template0');
  try{
    if(!fresh)await run([tool('pg_restore'),'--exit-on-error','--single-transaction','-d',name,dump],pg);
    await run(['bun','db/migrate.ts']);
    if(fresh)await run(['bun','-e',"import {seedRefs} from './db/seed';import {pool} from './src/db';await seedRefs();await pool.end()"]);
    await run(['bun','db/seed-waves.ts']);
    if(scenarios.length===1 && scenarios[0]==='19')
      await run(['bun','-e',"import {verifyDirectReturnSeed} from './db/verify-waves';import {pool} from './src/db';const c=await pool.connect();try{await verifyDirectReturnSeed(c)}finally{c.release();await pool.end()}"]);
    else await run(['bun','db/verify-waves.ts']);
    const app=Bun.spawn(['bun','src/server.ts'],{env,stdout:'ignore',stderr:'inherit'});
    try{
      const base='http://127.0.0.1:'+port;
      for(let i=0;i<100;i++){
        if(app.exitCode!==null)throw Error('Сервер остановлен');
        if(await fetch(base+'/health').then(r=>r.ok).catch(()=>false))break;
        await Bun.sleep(150);
      }
      await run(['node','scripts/wave-browser.ts',...scenarios]);
    }finally{app.kill();await app.exited;}
  }finally{await admin.query('drop database '+name);}
}finally{await admin.end();rmSync(dir,{recursive:true,force:true});}

