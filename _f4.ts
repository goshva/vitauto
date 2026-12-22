import { pool } from './src/db.ts';
const BASE='http://127.0.0.1:18193';
const ADMIN='11111111-aaaa-1111-1111-111111111101';
const L1='00000000-0000-0000-0000-000000000011';
const L2='00000000-0000-0000-0000-000000000012';
let cookie='';
const res:string[]=[]; const ok=(id:string,c:boolean,i:string)=>res.push(`${c?'PASS':'FAIL'} ${id}: ${i}`);
async function req(p:string,init:RequestInit={}){return fetch(BASE+p,{...init,headers:{...(init.headers||{}),cookie}});}
async function selCount(id:string){const r=await pool.query(`select count(*)::int n from line_selection where line_id=$1 and actor_id=$2`,[id,ADMIN]);return r.rows[0].n;}
async function lmRows(){const r=await pool.query(`select id,marked,marked_by_id from line_mark where id = any($1) order by id`,[[L1,L2]]);return JSON.stringify(r.rows);}
async function checked(id:string){const h=await (await req('/lines',{headers:{accept:'text/html'}})).text();const m=h.match(new RegExp(`<input[^>]*data-testid="mark-canon-${id}"[^>]*>`));return m?/(^|\s)checked(\s|>|$)/.test(m[0]):null;}
async function main(){
  const r=await fetch(BASE+'/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'login=admin&password=admin123',redirect:'manual'});
  cookie=(r.headers.get('set-cookie')||'').split(';')[0];
  await pool.query(`delete from line_selection where actor_id=$1`,[ADMIN]);
  // T02: selected=true → одна запись
  { const rr=await req(`/ui/lines/${L2}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=true'}); const n=await selCount(L2); ok('T02',rr.status===200&&n===1,`status=${rr.status} n=${n}`); }
  // T03: повтор selected=true → одна запись
  { await req(`/ui/lines/${L2}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=true'}); const n=await selCount(L2); ok('T03',n===1,`n=${n}`); }
  // T04: selected=false → выбор отсутствует
  { const rr=await req(`/ui/lines/${L2}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=false'}); const n=await selCount(L2); ok('T04',rr.status===200&&n===0,`status=${rr.status} n=${n}`); }
  // T05: повтор selected=false → выбор отсутствует
  { await req(`/ui/lines/${L2}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=false'}); const n=await selCount(L2); ok('T05',n===0,`n=${n}`); }
  // T06: selected отсутствует → 400, без мутации
  { await req(`/ui/lines/${L1}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=true'}); const before=await selCount(L1); const rr=await req(`/ui/lines/${L1}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:''}); const after=await selCount(L1); ok('T06',rr.status===400&&before===after,`status=${rr.status} before=${before} after=${after}`); }
  // T07: selected=invalid → 400, без мутации
  { const before=await selCount(L1); const rr=await req(`/ui/lines/${L1}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=maybe'}); const after=await selCount(L1); ok('T07',rr.status===400&&before===after,`status=${rr.status} before=${before} after=${after}`); }
  // T08: actorMarked=false, marked=true → checkbox unchecked
  { await pool.query(`delete from line_selection where actor_id=$1`,[ADMIN]); await pool.query(`insert into line_mark(id,marked,marked_by_id) values($1,true,$2) on conflict(id) do update set marked=true,marked_by_id=$2`,[L1,ADMIN]); const h=await (await req('/lines',{headers:{accept:'text/html'}})).text(); const m=h.match(new RegExp(`<input[^>]*data-testid="mark-canon-${L1}"[^>]*>`)); const chk=m?/(^|\s)checked(\s|>|$)/.test(m[0]):null; ok('T08',chk===false,`marked=true but checkbox checked=${chk}`); }
  // T09: actorMarked=true, marked=false → checkbox checked
  { await pool.query(`delete from line_mark where id=$1`,[L1]); await req(`/ui/lines/${L1}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=true'}); const chk=await checked(L1); ok('T09',chk===true,`actorMarked=true checkbox checked=${chk}`); }
  // T10: line_mark до и после идентично (снять выбор, сравнить line_mark)
  { const before=await lmRows(); await req(`/ui/lines/${L1}/toggle`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'selected=false'}); const after=await lmRows(); ok('T10',before===after,`before==after:${before===after}`); }
  // cleanup
  await pool.query(`delete from line_selection where actor_id=$1`,[ADMIN]);
  await pool.query(`delete from line_mark where id = any($1)`,[[L1,L2]]);
  console.log(res.join('\n'));
  const f=res.filter(r=>r.startsWith('FAIL')).length; console.log(`SUMMARY pass=${res.length-f} fail=${f}`);
  await pool.end(); process.exit(f?1:0);
}
main().catch(e=>{console.error('FATAL',e);process.exit(2);});
