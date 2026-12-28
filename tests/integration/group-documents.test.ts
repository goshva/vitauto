import {beforeEach,expect,test} from 'bun:test';
import {seedExtra,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';
import {request,USERS} from '../helpers/request.ts';

beforeEach(async()=>{await seedRefs();await seedExtra.clear()});

for(const [process,step] of [['return',3],['cancel_supplier',7]] as const){
  test(process+' — один документ на три строки с проверкой отката',async()=>{
    const order=(await pool.query("insert into customer_order(number,operation,author_id) values ('DOC','sale',$1) returning id",[USERS.manager])).rows[0].id;
    const ids=(await pool.query(`insert into line(customer_order_id,operation,status,quantity,process_id,process_step)
      select $1,'sale','return',1,$2,$3 from generate_series(1,3) returning id`,[order,process,step])).rows.map(r=>r.id).sort();
    const filters={tasks:'all',view:'all'};
    const panel=await request('/ui/lines/select-page',{method:'POST',
      body:new URLSearchParams({...filters,ids:ids.join(','),selected:'true'})},'manager');
    const html=await panel.text();
    expect(html.includes('id="step-evidence" required')).toBe(true);
    const attrs=html.split('data-testid="step-next"')[1]!.split('</button>')[0]!;
    expect(attrs).not.toContain(' disabled');
    const values=JSON.parse(attrs.match(/hx-vals="([^"]+)"/)![1]!.replaceAll('&quot;','"'));
    const send=(file=true,confirmed=true)=>{
      const body=new FormData();
      for(const [k,v] of Object.entries({...filters,...values,confirmed})) body.set(k,String(v));
      if(file) body.set('evidence',new File(['test'],'test.pdf'));
      return request('/ui/lines/step',{method:'POST',body},'manager');
    };
    expect((await send(false)).status).toBe(409);
    expect((await send(true,false)).status).toBe(409);
    const shipment=(await pool.query("insert into shipment(number,status,customer_order_id) values ('DOC-S','shipped',$1) returning id",[order])).rows[0].id;
    await pool.query('update line set shipment_doc_id=$1 where id=$2',[shipment,ids[2]]);
    expect((await send()).status).toBe(409);
    await pool.query('update line set shipment_doc_id=null where id=$1',[ids[2]]);
    const evidence=async()=> (await pool.query('select id,contents is not null as stored from step_evidence where line_id=any($1)',[ids])).rows;
    const steps=async()=> (await pool.query('select process_step from line where id=any($1)',[ids])).rows.map(r=>r.process_step);
    await pool.query("update line set status='new' where id=$1",[ids[2]]);
    expect((await send()).status).toBe(409);
    expect(await evidence()).toHaveLength(0);
    expect(await steps()).toEqual([step,step,step]);
    await pool.query("update line set status='return' where id=$1",[ids[2]]);
    expect((await send()).status).toBe(200);
    expect(await steps()).toEqual([step+1,step+1,step+1]);
    expect((await send()).status).toBe(409);
    const rows=await evidence();
    expect(rows).toHaveLength(3);
    expect(rows.filter(r=>r.stored)).toHaveLength(1);
    for(const row of rows){
      const path='/lines/step/evidence/'+row.id;
      expect(await (await request(path,{},'manager')).text()).toBe('test');
      expect((await request(path,{},'storekeeper')).status).toBe(404);
    }
  });
}
