import { Hono } from 'hono';
import { pool } from './db.ts';
import { record } from './audit';
import { roleOf } from './auth';
import { uuid } from './domain/uuid';
import { esc, layout } from './views/html.ts';
import { fleetCard, fleetTable, type FleetRow } from './views/fleet.ts';
import { whereOf } from './fleet-query.ts';
import { vehicleStatusTitle } from './domain/fleet-state.ts';

export const fleetUi = new Hono();
fleetUi.get('/fleet/maintenance',c=>c.redirect('/fleet'));

fleetUi.post('/ui/fleet/assign',async c=>{
  if(!['manager','admin'].includes(roleOf(c))) return c.text('Нет доступа',403);
  const form=await c.req.parseBody();
  const id=String(form.id), employee=form.employee==='release'?null:String(form.employee);
  if(!uuid.safeParse(id).success || (employee!==null && !uuid.safeParse(employee).success) ||
    !/^\d{1,9}$/.test(String(form.version))) return c.text('Проверьте автомобиль и сотрудника.',400);
  const db=await pool.connect();
  try {
    await db.query('begin');
    const before=(await db.query(`select employee_id from car where id=$1 and version=$2
      and deleted_at is null and customer_id is null and not inactive for update`,[id,form.version])).rows[0];
    if(!before || (employee && !(await db.query('select 1 from employee where id=$1 and not inactive and deleted_at is null for share',[employee])).rowCount)) {
      await db.query('rollback');
      return c.text('Машина или сотрудник изменились. Обновите карточку.',409);
    }
    await db.query('update car set employee_id=$2,version=version+1,updated_at=now() where id=$1',[id,employee]);
    await record(c,{entity:'car',entityId:id,action:'update',field:'employee_id',
      oldValue:before.employee_id,newValue:employee},db,{strict:true});
    await db.query('commit');
    return c.redirect('/fleet/'+id,303);
  } catch(error) {
    await db.query('rollback');
    if((error as {constraint?:string}).constraint==='car_employee_unique')
      return c.text('Сотруднику уже назначен автомобиль. Выберите другого сотрудника.',409);
    throw error;
  } finally {db.release();}
});

const carList = `select c.id,c.employee_id,c.version,c.name,c.code,c.status,c.year,c.mileage,d.name department,e.full_name employee,
  coalesce((select value_value from car_attribute where car_id=c.id and attr_kind='vin' and deleted_at is null limit 1),c.vin) vin,
  (select value_value from car_attribute where car_id=c.id and attr_kind='plate' and deleted_at is null limit 1) plate
  from car c left join department d on d.id=c.department_id and d.deleted_at is null
  left join employee e on e.id=c.employee_id where c.deleted_at is null and c.customer_id is null`;
const toFleetRow=(row:FleetRow)=>({...row,statusTitle:vehicleStatusTitle(row.status)});

export async function loadFleet(query: { status?: string; departmentId?: string } = {}): Promise<FleetRow[]> {
  const {sql,params}=whereOf(query);
  return (await pool.query<FleetRow>(carList+sql+' order by c.code,c.name',params)).rows.map(toFleetRow);
}

export function fleetPage(rows: FleetRow[], query: { status?: string }): string {
  const filter = query.status
    ? `<p class="hint" data-testid="fleet-filter">Показано: ${rows.length}. <a href="/fleet">Показать все</a></p>`
    : '';

  return layout({
    active: 'directories',
    title: 'Автопарк',
    testId: 'page-fleet',
    body: `<p class="hint" data-testid="fleet-summary">
    <a href="/directories?kind=fleet">← Справочники</a> · Машин: <strong>${rows.length}</strong> ·
    <a href="/directories?kind=client-cars">Клиентские авто</a>
  </p>
  ${filter}
  ${fleetTable(rows)}`,
  });
}

export async function fleetCardPage(id: string,canAssign=false): Promise<string | null> {
  const r = await pool.query<FleetRow>(carList+' and c.id=$1',[id]);
  if(!r.rows[0]) return null;
  const item=toFleetRow(r.rows[0]);
  const free=canAssign?(await pool.query(`select id,full_name from employee e
    where not inactive and deleted_at is null and not exists(
      select 1 from car where employee_id=e.id and deleted_at is null)
    order by full_name,id`)).rows:[];
  const wo = await pool.query<{ id: string; number: string | null; date: Date; status: string; total: string | null }>(
    `select id, number, date, status, total::text from work_order
      where car_id = $1 and deleted_at is null order by date desc limit 50`,
    [id],
  );

  return layout({
    active: 'directories',
    title: `${item.code ?? 'ТС'} — ${item.name}`,
    testId: 'page-fleet-card',
    body: `<div id="fleet-panel">
      ${canAssign?`<form method="post" action="/ui/fleet/assign" class="dir-tools">
        <input type="hidden" name="id" value="${id}">
        <input type="hidden" name="version" value="${item.version}">
        <label>Сотрудник <select required name="employee">
          <option value="">Выберите свободного сотрудника</option>
          ${free.map(e=>`<option value="${e.id}">${esc(e.full_name)}</option>`).join('')}
          ${item.employee_id?'<option value="release">Снять закрепление</option>':''}
        </select></label>
        <button class="primary">${item.employee_id?'Передать автомобиль':'Закрепить автомобиль'}</button>
      </form>`:''}
      ${fleetCard(item, wo.rows.map((x) => ({ ...x, date: x.date.toISOString().slice(0, 10) })))}
    </div>
    <p><a href="/fleet">← Весь автопарк</a></p>`,
  });
}

/** Страница «машина не найдена». */
export const fleetMissingPage = (id: string): string => layout({
  active: 'directories',
  title: 'Машина не найдена',
  testId: 'page-fleet-missing',
  body: `<p data-testid="fleet-error">Машины с идентификатором «${id}» нет.</p>
    <p><a href="/fleet">← Весь автопарк</a></p>`,
});
