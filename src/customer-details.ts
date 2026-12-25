import type { PoolClient } from 'pg';
import type { Context } from 'hono';
import { z } from 'zod';
import { record } from './audit';
import { pool } from './db';

const text=z.string().trim().max(255);
const date=z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/);
export const customerDetails=z.object({
  contacts:z.array(z.object({position:text.min(1),fio:text.min(1)})),
  contracts:z.array(z.object({
    id:z.string().uuid().optional(),version:z.number().int().positive().optional(),
    name:text.min(1),contract_date:date,valid_until:date,
    amount:z.string().trim().regex(/^(\d{1,16}([.,]\d{1,2})?)?$/),ikz:text,active:z.boolean()
  }))
});
export type Details=z.infer<typeof customerDetails>;
export class Invalid extends Error {}

export async function customerForm(id?:string,db:PoolClient | typeof pool=pool) {
  const {rows}=await db.query(`select full_name as fio from employee
    where deleted_at is null and not inactive and full_name<>''
    union select person->>'fio' from counterparty cross join lateral jsonb_array_elements(contacts) person
    where is_customer and deleted_at is null and not inactive order by 1`);
  const details:Details={contacts:[],contracts:[]};
  if(id) {
    details.contacts=(await db.query('select contacts from counterparty where id=$1',[id])).rows[0].contacts;
    details.contracts=(await db.query(`select id,version,name,
      coalesce(to_char(contract_date,'YYYY-MM-DD'),'') contract_date,
      coalesce(to_char(valid_until,'YYYY-MM-DD'),'') valid_until,
      coalesce(amount::text,'') amount,coalesce(ikz,'') ikz,not inactive active
      from contract where counterparty_id=$1 and deleted_at is null and (kind='customer' or kind is null)
      order by contract_date desc nulls last,name,id`,[id])).rows;
  }
  return {names:rows.map(r=>String(r.fio)),details};
}

export async function saveContracts(db:PoolClient,c:Context,party:string,items:Details['contracts'],editing:boolean) {
  const active:{id:string;title:string}[]=[];
  for(const item of items) {
    if(item.valid_until && item.contract_date && item.valid_until<item.contract_date)
      throw new Invalid('Срок действия договора не может закончиться раньше даты договора.');
    const args=[item.name,item.contract_date||null,item.valid_until||null,
      item.amount.replace(',','.')||null,item.ikz||null,!item.active,party];
    const fields='name,contract_date,valid_until,amount,ikz,inactive';
    const slots='$1,$2,$3,$4,$5,$6';
    let id=item.id;
    if(id) {
      if(!editing || !item.version) throw new Invalid('Проверьте договор.');
      const current=(await db.query(`select id,version from contract where id=$1 and counterparty_id=$2
        and deleted_at is null and (kind='customer' or kind is null) for update`,[id,party])).rows[0];
      if(current?.version!==item.version) throw new Invalid('Договор изменён. Обновите карточку заказчика.');
      const result=await db.query(`update contract set (${fields})=(${slots}),version=version+1,updated_at=now()
        where counterparty_id=$7 and id=$8 and (${fields}) is distinct from
        ($1::text,$2::timestamp,$3::date,$4::numeric,$5::text,$6::boolean)`,[...args,id]);
      if(!result.rowCount) continue;
    } else {
      id=(await db.query(`insert into contract (${fields},counterparty_id,kind)
        values (${slots},$7,'customer') returning id`,args)).rows[0].id as string;
    }
    await record(c,{entity:'contract',entityId:id,action:item.id?'update':'create',
      newValue:item.name,details:{directory:'contracts',party,item}},db,{strict:true});
    if(item.active) active.push({id,title:item.name});
  }
  return active;
}
