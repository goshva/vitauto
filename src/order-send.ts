import type { Context } from 'hono';
import { roleOf, userIdOf } from './auth.ts';
import { moveLines } from './lines-steps.ts';
import { readyOrders } from './order-ready.ts';
import { orderIndex } from './views/order-index.ts';
import { Problem } from './problem.ts';

export async function sendOrderGroups(c:Context) {
  const form=await c.req.formData();
  const key=String(form.get('key'));
  const op=form.get('view')==='purchases'?'purchase':'sale';
  const tokens=new Set(form.getAll('group').map(String));
  const role=roleOf(c);
  if (!userIdOf(c) || !/^[a-f0-9]{32}$/.test(key) || !tokens.size || form.get('confirmed')!=='true')
    throw new Problem(400,'invalid_order','Выберите и подтвердите переходы.');
  const current=(await readyOrders([key],op,role)).get(key)??[];
  const chosen=current.filter(g=>tokens.has(g.token));
  const messages:string[]=[];
  if (chosen.length!==tokens.size) messages.push('Состав или готовность изменились. Ничего не отправлено. Проверьте обновлённый список.');
  else {
    let moved=0;
    for (const group of chosen) {
      const first=group.lines[0]!;
      const response=await moveLines(c,{dir:'next',confirmed:true,
        reserve:group.lines.some(l=>l.reserveNeeded),
        customerReceipt:first.receiptShipment?{received:true}:undefined,
        selection:{receiptShipment:first.receiptShipment,
        ids:group.lines.map(l=>l.id),process:first.processId,step:first.processStep,
        orderScope:[key,first.activeCount].join('/'),
      }},new Map(group.lines.map(l=>[l.id,l.version])));
      const result=await response.json() as {message?:string;processed:number;completed:number};
      if (!response.ok) messages.push(group.label+' — '+result.message);
      else {
        moved+=result.processed;
        for (const other of chosen) other.lines[0]!.activeCount-=result.completed;
      }
    }
    messages.unshift('Переведено строк — '+moved+' из '+chosen.reduce((n,g)=>n+g.lines.length,0)+'.');
  }
  const filters={...Object.fromEntries(['number','customer','status','dateFrom','dateTo'].map(key=>[key,String(form.get(key)??'')])),
    page:String(Number(form.get('page'))||1)};
  return c.html(await orderIndex(op,filters,role,messages.join(' ')));
}
