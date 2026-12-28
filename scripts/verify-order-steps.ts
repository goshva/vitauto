// bun run scripts/verify-order-steps.ts [каталог результатов]
import {DATABASE_URL} from '../src/db.ts';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {PROCESSES} from '../src/domain/process-map.ts';

const chains=process.argv.includes('--chains');
const dir=resolve(process.argv.slice(2).find(arg=>arg!=='--chains')??'test-results/order-steps');
mkdirSync(dir,{recursive:true});
process.env.MAINTENANCE_DATABASE_URL=DATABASE_URL;
const {claimScratchDb,registeredDrop}=await import('../tests/helpers/scratch.ts');
type StepResult = {step:number,attempts:{result:string,to?:number,status?:string,code?:string}[]};
type RunResult = {process:string,result:string,step:number} & (StepResult | {history:StepResult[]});

function signature(row:RunResult) {
  const path='history' in row ? row.history : [row];
  return JSON.stringify([row.result,row.step,path.map(s=>[s.step,
    [...new Set(s.attempts.map(a=>JSON.stringify([a.result,a.to,a.status,a.code])))].sort()
  ])]);
}

async function run(){
  let failed=0;
  const baseline=new Map<string,string>();
  const name=await claimScratchDb();
  try{
    for(const mode of ['card','group']) for(const count of [1,3]){
      const url=new URL(DATABASE_URL);
      url.pathname='/'+name;
      const file=resolve(dir,(chains?'chain-':'')+mode+'-'+count+'.json');
      const setup=mode==='card' && count===1 ? [['db/migrate.ts'],['db/seed.ts']] :
        [['-e',"import {seedExtra} from './db/seed.ts';import {pool} from './src/db.ts';if((await pool.query('select current_database() db')).rows[0].db!==process.env.STEP_DB) throw Error('database');await seedExtra.clear();await pool.end()"]];
      for(const args of [...setup,['db/seed-full-grid.ts','--check'],
        ['tests/helpers/order-steps.ts',mode,String(count),file,...(chains?['--chains']:[])]]){
        const child=Bun.spawn([process.execPath,...args],{env:{...process.env,DATABASE_URL:url.href,STEP_DB:name},
          stdout:args[0]==='tests/helpers/order-steps.ts'?'inherit':'ignore',stderr:'inherit'});
        if(await child.exited) throw Error(args.join(' '));
      }
      const rows=await Bun.file(file).json();
      for(const row of rows as RunResult[]){
        const key=[mode,row.process,chains?'chain':row.step].join('/');
        if(count===1) baseline.set(key,signature(row));
        else if(baseline.get(key)!==signature(row)){
          console.error('Разные результаты для одной и трёх позиций',key);
          failed++;
        }
      }
      if(chains){
        if(rows.length!==PROCESSES.length) throw Error('Неполный прогон');
        const blocked=rows.filter((r:{result:string})=>r.result!=='finished');
        console.log(mode,count,'stopped',blocked.length);
        failed+=blocked.length;
        continue;
      }
      if(rows.length!==PROCESSES.reduce((n,p)=>n+p.steps.length,0)) throw Error('Неполная матрица');
      const stats:Record<string,number>={};
      for(const row of rows) {
        stats[row.result]=(stats[row.result]??0)+1;
        const key=row.process+'/'+row.step;

        const terminal=PROCESSES.find(p=>p.id===row.process)?.steps.length===row.step;
        if(row.result!==(terminal?'terminal':'moved')) {
          console.error(mode,count,key,row.result,row.attempts[0]);
          failed++;
        }
      }
      console.log(mode,count,stats);
    }
  }finally{await registeredDrop(name)}
  if(failed) process.exitCode=1;
}
await run().catch(e=>{console.error(e);process.exitCode=2});

