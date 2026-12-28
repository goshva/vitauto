import { saveEmployeeAccount } from './employee-account';
import { customerDetails, customerForm, Invalid, saveContracts, type Details } from './customer-details';
import { Hono, type Context } from 'hono';
import { pool } from './db.ts';
import { roleOf } from './auth.ts';
import { record } from './audit.ts';
import { uuid } from './domain/uuid.ts';
import { folded } from './sql-search.ts';
import { showServices } from './mechanic-services.ts';
import { activity, byKey, condition, vehicleColumns, type Directory } from './directory-spec.ts';
import { directoryPage, type Option } from './views/directories.ts';
import { paymentDirectory } from './payment-directory.ts';
import { isAllowed } from './domain/access.ts';
import { productCard } from './product-card.ts';
import { productUpload } from './product-upload';

export const directories = new Hono();
directories.route('/', productUpload);
directories.get('/directories/part/:id', productCard);
const size = 40;

/** car_attribute.attr_kind, которые живут отдельной таблицей, а не колонкой car (марка/модель/агрегат/шасси/vin/двигатель и госномер). */
const carAttrKinds = ['plate', 'brand', 'model', 'aggregate', 'chassis', 'vin', 'engine'] as const;
const carAttr = (kind: string) =>
  `(select a.value_value from car_attribute a where a.car_id=x.id and a.attr_kind='${kind}' and a.deleted_at is null limit 1)`;

function snapshot(d:Directory) {
  return (d.key==='customers'?'x.contacts,':'') + d.fields.map(f=>f.type==='plate' || carAttrKinds.includes(f.key as any) ? carAttr(f.key) + ' as ' + f.key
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
  const article=d.key==='nomenclature'?(c.req.query('article')??'').trim().slice(0,120):'';
  const number = Math.max(1,Math.min(100000,Math.trunc(Number(c.req.query('page'))) || 1));
  const options: Record<string,Option[]> = {};
  const joins:string[] = [];
  const vehicles=d.table==='car';
  const fields=vehicles?vehicleColumns:d.fields;
  const columns = fields.map(f => {
    if (f.type === 'plate' || carAttrKinds.includes(f.key as any)) return carAttr(f.key) + ' as ' + f.key;
    if (f.type === 'date') return "to_char(x."+f.key+",'DD.MM.YYYY') as "+f.key;
    if (!f.ref) return 'x.'+f.key+(['inactive','stock_enabled','divisible','package_quantity'].includes(f.key)?'::text as '+f.key:'');
    const source = byKey(f.ref)!;
    const alias = 'r'+joins.length;
    joins.push('left join '+source.table+' '+alias+' on '+alias+'.id=x.'+f.key);
    return alias+(f.ref==='cells'?'.code':f.ref==='employees'?'.full_name':'.name')+' as '+f.key;
  });
  if(vehicles) columns.push("(x.customer_id is null) as company");
  const archive=d.key==='employees' && c.req.query('archive')==='1';
  if(d.key==='employees') {
    joins.push('left join app_user u on u.employee_id=x.id');
    columns.push('u.login',...['created_at','updated_at','deleted_at','last_login_at'].map(key=>{
      const value=key==='last_login_at'?'u.last_login_at':'coalesce(u.'+key+',x.'+key+')';
      return "to_char("+value+" at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI:SS') as "+key;
    }));
    if(edit) values.accountLogin=(await pool.query('select login from app_user where employee_id=$1',[edit])).rows[0]?.login??'';
  }
  const sql = `select x.id,x.version,x.enabled,${columns.join(',')} from (select *,(${activity(d)}) as enabled from ${d.table} where ${archive?'deleted_at is not null':condition(vehicles?{...d,filter:undefined}:d,admin)}) x ${joins.join(' ')}`;
  const terms = fields.filter(f => f.key!=='inactive' && !['integer','decimal','date'].includes(f.type ?? ''))
    .map(f => folded('v.'+f.key)+" like $1");
  if(vehicles) terms.push('v.year::text like $1','v.mileage::text like $1',
    folded("case when v.company then 'Служебный' else 'Клиентский' end")+" like $1");
  if(d.key==='employees') terms.push("lower(v.login) like $1");
  const contractFilter = condition(byKey('contracts')!,admin);
  if (d.key==='customers' && q) terms.push(`exists(select 1 from contract c
    where c.counterparty_id=v.id and ${contractFilter}
    and ${folded("concat_ws(' ',c.name,c.contract_no,c.code,c.ikz)")} like $1)`);
  const params: unknown[] = [];
  if (q) params.push('%'+q.toLowerCase().replace(/[\\%_]/g, ch=>'\\'+ch)+'%');
  const view=d.key==='nomenclature'?c.req.query('show'):'';
  const show=view==='stock'||view==='bulk'?view:'all';
  const conditions=q?['('+terms.join(' or ')+')']:[];
  if(article){
    const slot=params.push(article);
    conditions.push(`strpos(part_key(v.article),part_key($${slot}))>0`);
  }
  if(show!=='all') conditions.push("v.stock_enabled='true'");
  if(show==='bulk') conditions.push("v.divisible='true'");
  const vehicleView=d.key==='client-cars'?'clients':c.req.query('view')==='company'?'company':'all';
  const vehicleCounts=vehicles?(await pool.query(`select count(*)::int as total,
    count(*) filter(where v.company)::int as company from (${sql}) v
    ${conditions.length?'where '+conditions.join(' and '):''}`,params)).rows[0]:undefined;
  if(vehicles && vehicleView!=='all') conditions.push(vehicleView==='company'?'v.company':'not v.company');
  const filter=conditions.length?'where '+conditions.join(' and '):'';
  const focus = c.req.query('focus') ?? c.req.query('added');
  if (d.fields.some(f=>f.key==='counterparty_id') && !error && !edit) values.counterparty_id=c.req.query('party') ?? '';
  const first = uuid.safeParse(focus).success ? '(v.id=$'+params.push(focus)+') desc,' : '';
  const result = await pool.query(`select *${d.key==='nomenclature'?',count(*) over() as total':''} from (${sql}) v ${filter}
    order by ${first}v.${d.fields[0]!.key},v.id limit ${size+1} offset ${(number-1)*size}`,params);
  const contracts = d.key==='customers' ? (await pool.query(`
    select id,counterparty_id,name,to_char(contract_date,'DD.MM.YYYY') as date,inactive
    from contract where counterparty_id=any($1::uuid[]) and ${contractFilter}
    order by inactive,contract_date desc nulls last,name,id`,[result.rows.slice(0,size).map(r=>r.id)])).rows : [];
  if(d.key==='client-cars' && !edit && !error) values.customer_id=c.req.query('customer')??'';
  const gridOnly=d.key==='nomenclature' && !edit && !error && c.req.header('X-Product-Grid')==='1';
  if(gridOnly) c.header('Cache-Control','private, no-store');
  for (const f of gridOnly?[]:vehicles && !edit?vehicleColumns:d.fields) {
    if (!f.ref) continue;
    const source = byKey(f.ref)!;
    if(f.ref==='employees') {
      options[f.key]=(await pool.query<Option>(`select e.id,e.full_name as title from employee e
        where e.deleted_at is null and not e.inactive and not exists(
          select 1 from car where employee_id=e.id and deleted_at is null and id is distinct from $1::uuid)
        order by e.full_name,e.id`,[edit??null])).rows;
      continue;
    }
    options[f.key] = (await pool.query<Option>(`select id, ${f.ref==='cells'?"concat_ws(' · ',code,(select w.name from warehouse w where w.id=warehouse_id))":"name"} as title${source.table==='counterparty' ? ",inn" : ''}
      from ${source.table} where ${condition(source)} order by title,id`)).rows;
  }
  const customer=d.key==='customers'?await customerForm(edit):undefined;
  if(customer && values.customerDetails) customer.details=JSON.parse(values.customerDetails);
  return c.html(directoryPage({d,admin,edit,customer,archive,vehicleView,vehicleCounts,changed:c.req.query('changed')==='1',q,article,number,options,error,values,show,gridOnly,
    contracts,rows:result.rows.slice(0,size),more:result.rows.length>size,focus}),error ? 400 : 200);
}

const allowed = (c:Context,d:Directory) => roleOf(c)==='admin' || (roleOf(c)==='manager' && !d.admin);
directories.get('/directories', async c => {
  if (c.req.query('kind')==='billing') {
    if (!isAllowed(roleOf(c),'invoice.manage')) return c.text('Нет доступа',403);
    c.header('Cache-Control','private, no-store');
    return c.html(await paymentDirectory(c.req.query(),roleOf(c)==='admin'));
  }
  if (roleOf(c)==='mechanic' && !c.req.query('kind')) return showServices(c);
  const kind=c.req.query('kind')??'customers';
  const d=byKey(kind==='fleet' && c.req.query('view')==='clients' && !c.req.query('edit')?'client-cars':kind);
  if (!d) return c.notFound();
  if (!allowed(c,d)) return c.text('Нет доступа',403);
  return page(c,d);
});



directories.post('/directories', async c => {
  const d = byKey(c.req.query('kind') ?? '');
  if (!d) return c.notFound();
  if (!allowed(c,d)) return c.text('Нет доступа',403);
  const form = await c.req.parseBody();
  const edit=c.req.query('edit');
  const remove=d.key==='employees' && form.remove==='1';
  if(remove) form.enabled='false';
  const toggle=form.enabled!==undefined;
  if (edit!==undefined || toggle) {
    if (roleOf(c)!=='admin') return c.text('Нет доступа',403);
    if (!uuid.safeParse(edit).success || !/^\d{1,9}$/.test(String(form.version)) ||
      (toggle && !['true','false'].includes(String(form.enabled)))) return c.text('Проверьте параметры.',400);
  }
  if(d.key==='nomenclature' && form.divisible_present==='1' && form.stock_enabled==='true')
    form.divisible ??= 'false';
  if(d.key==='contracts' && form.activity_present==='1') form.inactive=form.contract_active==='1'?'false':'true';
  const values = Object.fromEntries(d.fields.map(f=>[f.key,String(form[f.key] ?? '').trim()]));
  if(d.key==='employees') values.login=String(form.login??'').trim();
  if (edit) values.version=String(form.version);
  const db = await pool.connect();
  let id:string;
  let contracts:{id:string;title:string}[]=[];
  let details:Details|undefined;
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
    if(d.key==='employees' && edit && 'role' in form && values.role!==before.role)
      throw new Invalid('Нельзя изменить роль. Создайте нового сотрудника с другим логином.');
    const data:Record<string,string|boolean|null> = edit ? {} : {...d.fixed};
    if(!toggle && d.key==='customers' && typeof form.customerDetails==='string') {
      let raw:unknown;
      try { raw=JSON.parse(form.customerDetails); } catch { throw new Invalid('Проверьте данные заказчика.'); }
      const parsed=customerDetails.safeParse(raw);
      if(!parsed.success) throw new Invalid('Проверьте ФИО, должность и поля договоров.');
      details=parsed.data;
      values.customerDetails=JSON.stringify(details);
      data.contacts=JSON.stringify(details.contacts);
    }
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
      if (value.length > (['full_name','applicability_fact'].includes(f.key)?2000:255) || (f.options && !Object.hasOwn(f.options,value)))
        throw new Invalid('Проверьте поле «'+f.label+'».');
      if (f.type==='plate' || carAttrKinds.includes(f.key as any)) continue;
      if (f.type==='integer' && !/^\d{1,9}$/.test(value)) throw new Invalid('Укажите целое число в поле «'+f.label+'».');
      if(f.key==='amount' && !/^\d{1,16}([.,]\d{1,2})?$/.test(value)) throw new Invalid('Проверьте сумму договора.');
      if (f.type==='decimal' && f.key!=='amount' && !/^\d{1,8}([.,]\d{1,2})?$/.test(value)) throw new Invalid('Проверьте число в поле «'+f.label+'».');
      if (f.key==='year' && (+value<1886 || +value>new Date().getFullYear()+1)) throw new Invalid('Проверьте год выпуска.');
      if (f.ref) {
        const source = byKey(f.ref)!;
        if (!uuid.safeParse(value).success || !(await db.query(
          `select id from ${source.table} where id=$1 and ${condition(source)} for share`,[value])).rowCount)
          throw new Invalid('Выберите действующую запись в поле «'+f.label+'».');
      }
      data[f.key] = f.type==='decimal' || f.key==='package_quantity' ? value.replace(',','.') : value;
    }
    if (d.key==='nomenclature' && !toggle) {
      const merged={...before,...data};
      if(merged.stock_enabled==='false' && (
        ('divisible' in data && (edit || data.divisible==='true')) ||
        ['package_type_id','package_quantity','package_unit_id'].some(k=>k in data && (data[k] || before?.[k]))
      ))
        throw new Invalid('Для изменения фасовки включите складской учёт.');
      if(merged.divisible!=='true' && ['package_type_id','package_quantity','package_unit_id'].some(k=>data[k]))
        throw new Invalid('Для изменения упаковки отметьте «На развес».');
      if (merged.divisible!=='true') {
        for (const key of ['package_type_id','package_quantity','package_unit_id']) {
          merged[key]=null;
          data[key]=null;
        }
      } else if (!merged.package_quantity || !merged.package_unit_id)
        throw new Invalid('Для товара на развес укажите объём и единицу упаковки.');
      if (merged.package_quantity && (!/^\d{1,12}(\.\d{1,3})?$/.test(merged.package_quantity) || Number(merged.package_quantity)<=0))
        throw new Invalid('Объём должен быть положительным числом с точностью до 0,001.');
      if (!!merged.package_quantity!==!!merged.package_unit_id)
        throw new Invalid('Укажите объём и единицу измерения упаковки вместе.');
      if (merged.code && (await db.query('select 1 from nomenclature where code=$1 and deleted_at is null and id is distinct from $2',[merged.code,edit??null])).rowCount)
        throw new Invalid('Наш код уже занят другой позицией.');
      if (edit && (before.package_unit_id??before.unit_id)!==(merged.package_unit_id??merged.unit_id) &&
          (await db.query('select 1 from stock_move where nomenclature_id=$1 limit 1',[edit])).rowCount)
        throw new Invalid('Нельзя менять единицу учёта товара с движениями.');
    }
    if (d.key==='nomenclature' && 'analog_code' in data) {
      const {rows} = await db.query(`select id from nomenclature where code=$1 and deleted_at is null
        and not inactive and kind='good' limit 2 for share`,[data.analog_code]);
      data.analog_id = rows.length===1 && rows[0].id!==edit ? rows[0].id : null;
    }
    if(d.table==='car' && !toggle) {
      if ('vin' in form) data.vin=values.vin||null;
      if(edit && data.customer_id && (await db.query(`select 1 from line where car_id=$1
        union all select 1 from work_order where car_id=$1 limit 1`,[edit])).rowCount)
        throw new Invalid('Нельзя изменить заказчика автомобиля, связанного со строками или нарядами.');
    }
    const keys = Object.keys(data);
    if (edit) {
      id=edit;
      const sets=keys.map((key,i)=>key+'=$'+(i+1));
      sets.push('version=version+1','updated_at=now()');
      await db.query(`update ${d.table} set ${sets.join(',')} where id=$${keys.length+1}`,[...Object.values(data),edit]);
      if (!toggle && d.table==='car') {
        const attrChanged = (k:string) => form[k] !== undefined && values[k]!==(before[k]??'');
        for (const kind of carAttrKinds) {
          if (!attrChanged(kind)) continue;
          const updated = await db.query(`update car_attribute set value_value=$2,version=version+1,updated_at=now()
            where car_id=$1 and attr_kind=$3 and deleted_at is null`,[id,values[kind]||null,kind]);
          if (!updated.rowCount && values[kind]) await db.query(
            "insert into car_attribute(car_id,attr_kind,value_type,value_value) values($1,$3,'string',$2)",[id,values[kind],kind]);
        }
      }
      const after=(await db.query(read,[id])).rows[0];
      await record(c,{entity:d.table,entityId:id,action:remove?'delete':'update',field:toggle?'active':'directory',
        oldValue:toggle?String(before.enabled):JSON.stringify(before),newValue:toggle?String(after.enabled):JSON.stringify(after),
        details:{directory:d.key,before,after}},db,{strict:true});
    } else {
      const r = await db.query<{id:string}>(`insert into ${d.table} (${keys.join(',')})
        values (${keys.map((_,i)=>'$'+(i+1)).join(',')}) returning id`,Object.values(data));
      id = r.rows[0]!.id;
      if (d.key==='organizations') {
        const {rows:[party]}=await db.query(`insert into counterparty
          (name,full_name,short_name,code,inn,kpp,ogrn,is_customer,is_supplier)
          select name,full_name,short_name,code,inn,kpp,ogrn,true,true from organization where id=$1 returning id`,[id]);
        await db.query('update organization set counterparty_id=$2 where id=$1',[id,party.id]);
        await record(c,{entity:'counterparty',entityId:party.id,action:'create',newValue:values.name,
          details:{organizationId:id}},db,{strict:true});
      }
      if (d.table==='car') {
        for (const kind of carAttrKinds) {
          if (values[kind]) await db.query(
            "insert into car_attribute(car_id,attr_kind,value_type,value_value) values($1,$2,'string',$3)",[id,kind,values[kind]]);
        }
      }
      await record(c,{entity:d.table,entityId:id,action:'create',newValue:values.name || values.full_name || values.code,
        details:{directory:d.key}},db,{strict:true});
    }
    if(d.key==='employees') await saveEmployeeAccount(db,c,id,!edit,remove,values.login??'',String(form.initialPassword??''));
    if(details) contracts=await saveContracts(db,c,id,details.contracts,!!edit);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    const code = (e as {code?:string}).code;
    if (e instanceof Invalid) error=e.message;
    else if ((e as {constraint?:string}).constraint==='car_employee_unique') error='За сотрудником уже закреплён автомобиль. Сначала освободите его.';
    else if ((e as {constraint?:string}).constraint==='app_user_login_unique') error='Логин уже занят. Выберите другой логин.';
    else if (code==='23505') error='Запись с такими реквизитами уже существует.';
    else if (code?.startsWith('22') || code==='23514') error='Проверьте значения полей.';
    else throw e;
  } finally { db.release(); }
  if (d.key==='customers' && !edit && c.req.header('Accept')==='application/json') {
    if (error) return c.json({message:error},400);
    return c.json({id:id!,contracts,name:values.name,inn:values.inn,full_name:values.full_name,code:values.code},201);
  }
  if (error) return page(c,d,error,values);
  if(remove) return c.redirect('/directories?kind=employees&archive=1&focus='+id!,303);
  return c.redirect('/directories?kind='+d.key+'&added='+id!+(edit?'&changed=1':''),303);
});
