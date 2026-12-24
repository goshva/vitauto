import { Hono, type Context } from 'hono';
import { pool } from './db.ts';
import { roleOf } from './auth.ts';
import { record } from './audit.ts';
import { uuid } from './domain/uuid.ts';
import { folded } from './sql-search.ts';
import { showServices } from './mechanic-services.ts';
import { activity, byKey, condition, type Directory } from './directory-spec.ts';
import { directoryPage, type Option } from './views/directories.ts';
import { paymentDirectory } from './payment-directory.ts';
import { isAllowed } from './domain/access.ts';

export const directories = new Hono();
const size = 40;

/** car_attribute.attr_kind, которые живут отдельной таблицей, а не колонкой car (марка/модель/агрегат/шасси/vin/двигатель и госномер). */
const carAttrKinds = ['plate', 'brand', 'model', 'aggregate', 'chassis', 'vin', 'engine'] as const;
const carAttr = (kind: string) =>
  `(select a.value_value from car_attribute a where a.car_id=x.id and a.attr_kind='${kind}' and a.deleted_at is null limit 1)`;

function snapshot(d:Directory) {
  return d.fields.map(f=>f.type==='plate' || carAttrKinds.includes(f.key as any) ? carAttr(f.key) + ' as ' + f.key
    : f.type==='date' ? "to_char(x."+f.key+",'YYYY-MM-DD') as "+f.key : 'x.'+f.key+'::text as '+f.key).join(',');
}

async function page(c:Context, d:Directory, error = '', values:Record<string,string> = {}) {
  const admin = roleOf(c)==='admin';
  const edit = c.req.query('edit');
  if (edit !== undefined) {
    if (!admin) return c.text('Нет доступа',403);
    if (!uuid.safeParse(edit).success) return c.notFound();
    const {rows:[current]} = await pool.query(`select version,${snapshot(d)} from ${d.table} x
      where id=$1 and ${condition(d,true)}`,[edit]);
    if (!current) return c.notFound();
    if (!error) values=current;
    else if (String(current.version)!==values.version)
      return c.text('Запись уже изменена. Обновите список и повторите правку.',409);
  }
  const q = (c.req.query('q') ?? '').trim().slice(0,120);
  const number = Math.max(1,Math.min(100000,Math.trunc(Number(c.req.query('page'))) || 1));
  const options: Record<string,Option[]> = {};
  const joins:string[] = [];
  const columns = d.fields.map(f => {
    if (f.type === 'plate' || carAttrKinds.includes(f.key as any)) return carAttr(f.key) + ' as ' + f.key;
    if (f.type === 'date') return "to_char(x."+f.key+",'DD.MM.YYYY') as "+f.key;
    if (!f.ref) return 'x.'+f.key;
    const source = byKey(f.ref)!;
    const alias = 'r'+joins.length;
    joins.push('left join '+source.table+' '+alias+' on '+alias+'.id=x.'+f.key);
    return alias+'.name as '+f.key;
  });
  const sql = `select x.id,x.version,x.enabled,${columns.join(',')} from (select *,(${activity(d)}) as enabled from ${d.table} where ${condition(d,admin)}) x ${joins.join(' ')}`;
  const terms = d.fields.filter(f => !['integer','decimal','date'].includes(f.type ?? ''))
    .map(f => folded('v.'+f.key)+" like $1");
  const params: unknown[] = [];
  if (q) params.push('%'+q.toLowerCase().replace(/[\\%_]/g, ch=>'\\'+ch)+'%');
  const filter = q ? 'where '+terms.join(' or ') : '';
  const focus = c.req.query('focus') ?? c.req.query('added');
  if (d.fields.some(f=>f.key==='counterparty_id') && !error && !edit) values.counterparty_id=c.req.query('party') ?? '';
  const first = uuid.safeParse(focus).success ? '(v.id=$'+params.push(focus)+') desc,' : '';
  const result = await pool.query(`select * from (${sql}) v ${filter}
    order by ${first}v.${d.fields[0]!.key},v.id limit ${size+1} offset ${(number-1)*size}`,params);
  for (const f of d.fields) {
    if (!f.ref) continue;
    const source = byKey(f.ref)!;
    options[f.key] = (await pool.query<Option>(`select id, name as title${source.table==='counterparty' ? ",inn" : ''}
      from ${source.table} where ${condition(source)} order by name,id`)).rows;
  }
  return c.html(directoryPage({d,admin,edit,changed:c.req.query('changed')==='1',q,number,options,error,values,
    rows:result.rows.slice(0,size),more:result.rows.length>size,focus}),error ? 400 : 200);
}

const allowed = (c:Context,d:Directory) => roleOf(c)==='admin' || (roleOf(c)==='manager' && !d.admin);
directories.get('/directories', async c => {
  if (c.req.query('kind')==='billing') {
    if (!isAllowed(roleOf(c),'invoice.manage')) return c.text('Нет доступа',403);
    c.header('Cache-Control','private, no-store');
    return c.html(await paymentDirectory(c.req.query(),roleOf(c)==='admin'));
  }
  if (roleOf(c)==='mechanic' && !c.req.query('kind')) return showServices(c);
  const d = byKey(c.req.query('kind') ?? 'customers');
  if (!d) return c.notFound();
  if (!allowed(c,d)) return c.text('Нет доступа',403);
  return page(c,d);
});

class Invalid extends Error {}

directories.post('/directories', async c => {
  const d = byKey(c.req.query('kind') ?? '');
  if (!d) return c.notFound();
  if (!allowed(c,d)) return c.text('Нет доступа',403);
  const form = await c.req.parseBody();
  const edit=c.req.query('edit');
  const toggle=form.enabled!==undefined;
  if (edit!==undefined || toggle) {
    if (roleOf(c)!=='admin') return c.text('Нет доступа',403);
    if (!uuid.safeParse(edit).success || !/^\d{1,9}$/.test(String(form.version)) ||
      (toggle && !['true','false'].includes(String(form.enabled)))) return c.text('Проверьте параметры.',400);
  }
  const values = Object.fromEntries(d.fields.map(f=>[f.key,String(form[f.key] ?? '').trim()]));
  if (edit) values.version=String(form.version);
  const db = await pool.connect();
  let id:string;
  let error = '';
  try {
    await db.query('begin');
    const read = `select ${snapshot(d)},(${activity(d)}) as enabled from ${d.table} x
      where id=$1 and ${condition(d,true)}`;
    const before = edit ? (await db.query(read+' and version=$2 for update of x',[edit,form.version])).rows[0] : null;
    if (edit && !before) {
      await db.query('rollback');
      return c.text('Запись уже изменена или недоступна. Обновите список.',409);
    }
    const data:Record<string,string|boolean|null> = edit ? {} : {...d.fixed};
    if (toggle) {
      if (d.table==='service_kind') data.active=form.enabled==='true';
      else data.inactive=form.enabled==='false';
    }
    for (const f of toggle ? [] : d.fields) {
      if (edit && !(f.key in form)) continue;
      const value = values[f.key]!;
      if (!value && f.required) throw new Invalid('Заполните поле «'+f.label+'».');
      if (edit && (before[f.key]??'')===value) continue;
      if (!value) {
        if (edit && f.type!=='plate' && !carAttrKinds.includes(f.key as any)) data[f.key]=f.key==='sort'?'0':null;
        continue;
      }
      if (value.length > 255 || (f.options && !Object.hasOwn(f.options,value)))
        throw new Invalid('Проверьте поле «'+f.label+'».');
      if (f.type==='plate' || carAttrKinds.includes(f.key as any)) continue;
      if (f.type==='integer' && !/^\d{1,9}$/.test(value)) throw new Invalid('Укажите целое число в поле «'+f.label+'».');
      if (f.type==='decimal' && !/^\d{1,8}([.,]\d{1,2})?$/.test(value)) throw new Invalid('Проверьте число в поле «'+f.label+'».');
      if (f.key==='year' && (+value<1886 || +value>new Date().getFullYear()+1)) throw new Invalid('Проверьте год выпуска.');
      if (f.ref) {
        const source = byKey(f.ref)!;
        if (!uuid.safeParse(value).success || !(await db.query(
          `select id from ${source.table} where id=$1 and ${condition(source)} for share`,[value])).rowCount)
          throw new Invalid('Выберите действующую запись в поле «'+f.label+'».');
      }
      data[f.key] = f.type==='decimal' ? value.replace(',','.') : value;
    }
    const keys = Object.keys(data);
    if (edit) {
      id=edit;
      const sets=keys.map((key,i)=>key+'=$'+(i+1));
      sets.push('version=version+1','updated_at=now()');
      await db.query(`update ${d.table} set ${sets.join(',')} where id=$${keys.length+1}`,[...Object.values(data),edit]);
      if (!toggle && d.key==='fleet') {
        const attrChanged = (k:string) => form[k] !== undefined && values[k]!==(before[k]??'');
        if ('plate' in form && values.plate!==(before.plate??'')) {
          const updated=await db.query(`update car_attribute set value_value=$2,version=version+1,updated_at=now()
            where car_id=$1 and attr_kind='plate' and deleted_at is null`,[id,values.plate||null]);
          if (!updated.rowCount && values.plate) await db.query(
            "insert into car_attribute(car_id,attr_kind,value_type,value_value) values($1,'plate','string',$2)",[id,values.plate]);
        }
        for (const kind of carAttrKinds) {
          if (!attrChanged(kind)) continue;
          const updated = await db.query(`update car_attribute set value_value=$2,version=version+1,updated_at=now()
            where car_id=$1 and attr_kind=$3 and deleted_at is null`,[id,values[kind]||null,kind]);
          if (!updated.rowCount && values[kind]) await db.query(
            "insert into car_attribute(car_id,attr_kind,value_type,value_value) values($1,$3,'string',$2)",[id,values[kind],kind]);
        }
      }
      const after=(await db.query(read,[id])).rows[0];
      await record(c,{entity:d.table,entityId:id,action:'update',field:toggle?'active':'directory',
        oldValue:toggle?String(before.enabled):JSON.stringify(before),newValue:toggle?String(after.enabled):JSON.stringify(after),
        details:{directory:d.key,before,after}},db,{strict:true});
    } else {
      const r = await db.query<{id:string}>(`insert into ${d.table} (${keys.join(',')})
        values (${keys.map((_,i)=>'$'+(i+1)).join(',')}) returning id`,Object.values(data));
      id = r.rows[0]!.id;
      if (d.key==='fleet') {
        if (values.plate) await db.query(
          "insert into car_attribute(car_id,attr_kind,value_type,value_value) values($1,'plate','string',$2)",[id,values.plate]);
        for (const kind of carAttrKinds) {
          if (values[kind]) await db.query(
            "insert into car_attribute(car_id,attr_kind,value_type,value_value) values($1,$2,'string',$3)",[id,kind,values[kind]]);
        }
      }
      await record(c,{entity:d.table,entityId:id,action:'create',newValue:values.name || values.full_name || values.code,
        details:{directory:d.key}},db,{strict:true});
    }
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    const code = (e as {code?:string}).code;
    if (e instanceof Invalid) error=e.message;
    else if (code==='23505') error='Запись с такими реквизитами уже существует.';
    else if (code?.startsWith('22') || code==='23514') error='Проверьте значения полей.';
    else throw e;
  } finally { db.release(); }
  if (error) return page(c,d,error,values);
  return c.redirect('/directories?kind='+d.key+'&added='+id!+(edit?'&changed=1':''),303);
});