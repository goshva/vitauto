import type { PoolClient } from 'pg';
import type { Context } from 'hono';
import { record } from './audit';
import { readProducts, SheetError } from './product-sheet';

type Rows=Awaited<ReturnType<typeof readProducts>>;
const refs={brand_id:'brand',unit_id:'unit',package_unit_id:'unit',package_type_id:'package_type',storage_cell_id:'storage_cell'};
const fold=(v:string)=>v.trim().toLowerCase();
const brandKey=(v:string)=>fold(v)==='оао уаз'?'uaz':fold(v);
const keys=Object.keys(refs) as (keyof typeof refs)[];

export async function planProducts(db:PoolClient, rows:Rows) {
  const sources=new Map<string,Map<string,string[]>>();
  for (const table of new Set(Object.values(refs))) {
    const cells=table==='storage_cell';
    const {rows:items}=await db.query(`select id,${cells?'code':'name'} title from ${table}
      where deleted_at is null and not inactive ${cells?'and not blocked':''}`);
    const map=new Map<string,string[]>();
    for(const i of items){
      const k=fold(i.title);
      map.set(k,[...(map.get(k)??[]),i.id]);
    }
    sources.set(table,map);
  }
  const {rows:hits}=await db.query(`with src as (select r->>'article' article,r->>'code' code,idx::int
    from jsonb_array_elements($1::jsonb) with ordinality t(r,idx)), matched as (
      select idx,n.* from src s join nomenclature n on n.code=s.code where s.code<>'' and n.deleted_at is null
      union all
      select idx,n.* from src s join nomenclature n on catalog_fold(trim(n.article))=catalog_fold(s.article)
        where s.code='' and n.deleted_at is null
    ) select m.idx,m.id,m.version,m.kind,m.code,m.inactive,m.article,b.name brand,
      coalesce(m.package_unit_id,m.unit_id) base,exists(select from stock_move where nomenclature_id=m.id) moved
      from matched m left join brand b on b.id=m.brand_id order by idx,m.id`,
    [JSON.stringify(rows.map(r=>({code:r.values.code,article:r.values.article})))]);
  const byLine=new Map<number,typeof hits>();
  for(const h of hits) byLine.set(h.idx,[...(byLine.get(h.idx)??[]),h]);
  const seen=new Set<string>();
  return rows.map(({line,values:v,issues,full},index)=>{
    const data:Record<string,string|null>={...v,full_name:full,kind:'good'};
    for(const k of Object.keys(data)) if(!data[k]) delete data[k];
    const create:Partial<Record<keyof typeof refs,string>>={};
    for(const k of keys){
      if(!v[k]) continue;
      const map=sources.get(refs[k])!;
      const found=map.get(fold(v[k])) ?? (k==='brand_id'?map.get(brandKey(v[k])):undefined);
      if(found?.length===1) data[k]=found[0]!;
      else if(found || k==='storage_cell_id') issues.push('Проверьте справочник · '+v[k]);
      else create[k]=v[k];
    }
    const matches=byLine.get(index+1)??[];
    const chosen=matches.filter(m=>v.code || !v.brand_id || !m.brand || brandKey(m.brand)===brandKey(v.brand_id));
    const old=chosen[0];
    if(chosen.length>1) issues.push('Неоднозначная позиция · укажите наш код');
    if(old && (old.kind!=='good'||old.inactive||fold(old.article??'')!==fold(v.article)))
      issues.push('Код занят или товар недоступен');
    if(old?.moved && old.base!==(data.package_unit_id??data.unit_id)) issues.push('У товара с движениями меняется единица учёта');
    const identity=old?.id??(v.code?'code:'+v.code:'article:'+JSON.stringify([fold(v.article),brandKey(v.brand_id)]));
    if(seen.has(identity)) issues.push('Повтор позиции в файле');
    seen.add(identity);
    if(v.divisible==='false') Object.assign(data,{package_quantity:null,package_unit_id:null,package_type_id:null});
    else if(!v.package_type_id) data.package_type_id=null;
    return {line,values:v,issues,full,create,data,id:old?.id,version:old?.version,code:old?.code||v.code};
  });
}
export type Plan=Awaited<ReturnType<typeof planProducts>>;
export async function saveProducts(c:Context,db:PoolClient,plan:Plan){
  if(plan.some(p=>p.issues.length)) throw new SheetError('Исправьте ошибки перед загрузкой.');
  const created=new Map<string,string>();
  for(const p of plan){
    for(const key of keys){
      const title=p.create[key];
      if(!title) continue;
      const table=refs[key], cache=table+':'+fold(title);
      if(!created.has(cache)){
        const res=await db.query(`insert into ${table}(name) values($1) returning id`,[title]);
        created.set(cache,res.rows[0].id);
      }
      p.data[key]=created.get(cache)!;
    }
    const fields=Object.keys(p.data), args=Object.values(p.data);
    const sql=p.id?`update nomenclature set ${fields.map((f,i)=>f+'=$'+(i+1)).join(',')},
      updated_at=now(),version=version+1 where id=$${args.length+1} and version=$${args.length+2}`
      :`insert into nomenclature(${fields.join(',')}) values(${fields.map((_,i)=>'$'+(i+1)).join(',')})`;
    const {rows:[saved]}=await db.query(sql+' returning id,code',p.id?[...args,p.id,p.version]:args);
    if(!saved) throw new SheetError('Справочник изменился. Повторите проверку.');
    p.code=saved.code;
    await record(c,{entity:'nomenclature',entityId:saved.id,action:p.id?'update':'create',
      newValue:p.code,details:{source:'Excel',line:p.line,article:p.values.article}},db,{strict:true});
  }
}
