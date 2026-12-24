import type { Context } from 'hono';
import { pool } from './db.ts';
import { record } from './audit.ts';
import { Problem } from './problem.ts';
import { canPrice, multiplierFromPercent } from './domain/line-pricing.ts';
import { roleOf, actorOf } from './auth.ts';
import { checkLineOrderAuthor } from './domain/document-rights.ts';
import { canPlanShipment, isShipmentPlanField } from './domain/shipment-plan.ts';
import { requestFields, sourceFields } from './domain/manual-line-fields.ts';

type Value = string | number | boolean | null;
const numeric = new Set(['quantity','sale_price','cost_price','norm_hours','rrc','coefficient']);
const references = new Set(['nomenclature_id','batch_id','cell_id','zone_id','warehouse_id','car_id']);

function normalize(field: string, value: Value) {
  if (value === null) return null;
  if (field === 'planned_shipment_number') {
    if (typeof value !== 'string' || value.trim().length > 100 || /[\r\n\0]/.test(value))
      throw new Problem(400,'bad_request','Введите номер отгрузки до 100 символов.',field);
    return value.trim() || null;
  }
  if (field === 'order_date' || field === 'planned_shipment_date') {
    const iso = String(value).replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1');
    const d = new Date(iso);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== iso)
      throw new Problem(400,'bad_request','Введите дату в формате ДД.ММ.ГГГГ.',field);
    return iso;
  }
  if (numeric.has(field) && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(value)))
    throw new Problem(400,'bad_request','Введите число.',field);
  if (field === 'signed_original' && typeof value !== 'boolean')
    throw new Problem(400,'bad_request','Выберите, подписан ли оригинал.',field);
  return value;
}

// Разрешённые имена колонок берутся только из фиксированных списков выше и в manual-line-fields.
export async function changeLineField(c: Context, id: string, field: string, input: Value,
  ifMatch: string | undefined, confirmed: boolean) {
  const admin = roleOf(c) === 'admin';
  const percent = field === 'markup_percent';
  if (['markup_percent','coefficient','sale_price','rrc','cost_price'].includes(field) && !canPrice(roleOf(c)))
    throw new Problem(403,'forbidden','Нет права редактировать цены.');
  if (percent) {
    const trimmed = String(input).trim();
    if (trimmed === '') { field='coefficient'; input='1.000'; }
    else {
      const multiplier = multiplierFromPercent(trimmed);
      if (multiplier == null) throw new Problem(400,'bad_request','Введите наценку от −100% с точностью до 0,1%.',field);
      field='coefficient'; input=multiplier;
    }
  }
  const fact = requestFields.has(field);
  const plan = isShipmentPlanField(field);
  const adminOnly = plan || fact || field === 'internal_order_number' || field === 'order_date';
  if (!plan && !sourceFields.has(field) && !references.has(field))
    throw new Problem(400,'field_readonly',`Поле «${field}» не редактируется вручную.`,field);
  if (adminOnly && !admin) throw new Problem(403,'forbidden','Исправление доступно администратору.');
  if (admin && !confirmed) throw new Problem(409,'confirmation_required','Подтвердите изменение после проверки последствий.');
  if (admin && !/^\d+$/.test(ifMatch ?? '')) throw new Problem(428,'version_required','Нужна актуальная версия строки. Обновите страницу.');
  const db = await pool.connect();
  try {
    await db.query('begin');
    const {rows:[current]} = await db.query(`select l.version,l.status,l.signed_original,l.operation,l.shipment_doc_id,l.process_id,l.process_step,
      l.sale_price::text,l.coefficient::text,l.rrc,l.cost_price,${fact ? 'f' : 'l'}.${field === 'markup_percent' ? 'rrc' : field}::text as old_value
      from line l left join line_fact f on f.id=l.id where l.id=$1 and not l.deleted for update of l`,[id]);
    if (!current) throw new Problem(404,'not_found','Строка не найдена.');
    // Право ПО АВТОРУ ЗАКАЗА (ФТ v2 п. 20, W1-02): коммерческой правкой позиции
    // распоряжается автор customer_order, а не автор строки. Проверка внутри
    // транзакции и под блокировкой строки — до любого изменения.
    const authorDenial = await checkLineOrderAuthor(db, actorOf(c), id);
    if (authorDenial) throw authorDenial;
    if (['closed','shipped','return'].includes(current.status) && !(admin && sourceFields.has(field)))
      throw new Problem(409,'line_closed','Строка закрыта для этой операции.');
    if (ifMatch !== undefined && Number(ifMatch) !== current.version)
      throw new Problem(409,'version_conflict',`Строку изменили: ожидалась версия ${ifMatch}, в базе ${current.version}. Откройте строку заново.`);
    if (plan && !canPlanShipment(current.operation, !!current.shipment_doc_id, current.status, current.process_id, current.process_step))
      throw new Problem(409,'shipment_locked','Реквизиты доступны только до формирования ведомости по активной продаже.',field);
    const value = normalize(field,input);
    if (field==='coefficient' && (value==null || Number(value)<0 || Number(value)>=1e12 || /\.\d{3}.*[1-9]/.test(String(value))))
      throw new Problem(400,'bad_request','Введите неотрицательный коэффициент с точностью до 0,001.',field);
    if (field==='coefficient' && !(Number(current.rrc)>0 || Number(current.cost_price)>0))
      throw new Problem(400,'bad_request','Сначала укажите РРЦ или себестоимость.',field);
    if (['rrc','cost_price','sale_price'].includes(field) && value!=null && (Number(value)<0 || Number(value)>=1e13 || /\.\d{2}.*[1-9]/.test(String(value))))
      throw new Problem(400,'bad_request','Укажите неотрицательную цену с точностью до копейки.',field);
    let newValue = value;
    if (fact) {
      await db.query(`insert into line_fact(id,"${field}") values ($1,$2)
        on conflict (id) do update set "${field}"=excluded."${field}"`,[id,value]);
    }
    // При ручной цене (coefficient IS NULL) смена базы не должна менять цену.
    const retail = field==='rrc' ? '$2::numeric' : 'rrc';
    const cost = field==='cost_price' ? '$2::numeric' : 'cost_price';
    const base = `case when ${retail}>0 then ${retail} when ${cost}>0 then ${cost} end`;
    const assignment = field === 'coefficient'
      ? `coefficient=$2::numeric, sale_price=round((${base})*$2::numeric,2),`
      : field==='rrc' || field==='cost_price'
      ? `"${field}"=$2::numeric, sale_price=case when coefficient is null then sale_price else round((${base})*coefficient,2) end,`
      : field === 'sale_price' ? 'sale_price=$2, coefficient=null,'
      : fact ? '' : `"${field}"=$2,`;
    const {rows:[after]} = await db.query(`update line set ${assignment} version=version+1, updated_at=now()
      where id=$1 returning version,sale_price::text,coefficient::text${fact ? '' : `, "${field}"::text as new_value`}`,
      fact ? [id] : [id,value]);
    if (admin && !fact) newValue = after.new_value;
    await record(c, {
      entity:'line',entityId:id,action:'update',field,oldValue:current.old_value,newValue,
      comment:field === 'sale_price' ? 'Цена введена вручную, коэффициент стал расчётным' : undefined,
      details:{
        status:current.status, signedOriginal:current.signed_original, versionBefore:current.version, versionAfter:after.version,
        ...(admin ? {confirmed:true} : {}),
        ...(percent ? {inputField:'markup_percent'} : {}),
        ...(['coefficient','rrc','cost_price'].includes(field) ? {salePriceBefore:current.sale_price,salePriceAfter:after.sale_price} : {}),
        ...(field === 'sale_price' ? {coefficientBefore:current.coefficient,coefficientAfter:after.coefficient} : {}),
      },
    }, db, {strict:admin});
    await db.query('commit');
    return {version:Number(after.version),
      ...(field === 'coefficient' ? {salePrice:after.sale_price} : {}),
      ...(field === 'sale_price' ? {coefficientCalculated:true} : {})};
  } catch (error) {
    await db.query('rollback');
    if ((error as {code?:string}).code==='22003') throw new Problem(400,'bad_request','Результат слишком велик. Проверьте цену и коэффициент.',field);
    throw error;
  } finally { db.release(); }
}
