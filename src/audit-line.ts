import type { Context } from 'hono';
import { pool } from './db.ts';
import { record } from './audit.ts';
import { Problem } from './problem.ts';
import { roleOf } from './auth.ts';
import { requestFields, sourceFields } from './domain/manual-line-fields.ts';

type Value = string | number | boolean | null;
const numeric = new Set(['quantity','sale_price','cost_price','norm_hours','rrc','coefficient']);
const references = new Set(['nomenclature_id','batch_id','cell_id','zone_id','warehouse_id']);

function normalize(field: string, value: Value) {
  if (value === null) return null;
  if (field === 'order_date') {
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
  const fact = requestFields.has(field);
  const adminOnly = fact || field === 'internal_order_number' || field === 'order_date';
  if (!sourceFields.has(field) && !references.has(field))
    throw new Problem(400,'field_readonly',`Поле «${field}» не редактируется вручную.`,field);
  if (adminOnly && !admin) throw new Problem(403,'forbidden','Исправление доступно администратору.');
  if (admin && !confirmed) throw new Problem(409,'confirmation_required','Подтвердите изменение после проверки последствий.');
  if (admin && !/^\d+$/.test(ifMatch ?? '')) throw new Problem(428,'version_required','Нужна актуальная версия строки. Обновите страницу.');
  const db = await pool.connect();
  try {
    await db.query('begin');
    const {rows:[current]} = await db.query(`select l.version,l.status,l.signed_original,
      l.sale_price::text,l.coefficient::text,${fact ? 'f' : 'l'}."${field}"::text as old_value
      from line l left join line_fact f on f.id=l.id where l.id=$1 and not l.deleted for update of l`,[id]);
    if (!current) throw new Problem(404,'not_found','Строка не найдена.');
    if (['closed','shipped','return'].includes(current.status) && !(admin && sourceFields.has(field)))
      throw new Problem(409,'line_closed','Строка закрыта для этой операции.');
    if (ifMatch !== undefined && Number(ifMatch) !== current.version)
      throw new Problem(409,'version_conflict',`Строку изменили: ожидалась версия ${ifMatch}, в базе ${current.version}. Откройте строку заново.`);
    const value = normalize(field,input);
    let newValue = value;
    if (fact) {
      await db.query(`insert into line_fact(id,"${field}") values ($1,$2)
        on conflict (id) do update set "${field}"=excluded."${field}"`,[id,value]);
    }
    const assignment = field === 'coefficient'
      ? 'coefficient=$2::numeric, sale_price=case when rrc is null or rrc=0 then sale_price else round(rrc*$2::numeric,2) end,'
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
        ...(field === 'coefficient' ? {salePriceBefore:current.sale_price,salePriceAfter:after.sale_price} : {}),
        ...(field === 'sale_price' ? {coefficientBefore:current.coefficient,coefficientAfter:after.coefficient} : {}),
      },
    }, db, {strict:admin});
    await db.query('commit');
    return {version:Number(after.version),
      ...(field === 'coefficient' ? {salePrice:after.sale_price} : {}),
      ...(field === 'sale_price' ? {coefficientCalculated:true} : {})};
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
}
