import type { PoolClient } from 'pg';

type Input = {article?:string|null; name:string};

// Два совпавших поля уточняют одно. При равенстве кандидатов выбор остаётся за менеджером.
export async function matchImportedParts(db:Pick<PoolClient,'query'>,items:Input[]) {
  const result=items.map(():string|null=>null);
  if (!items.length) return result;
  const {rows}=await db.query<{idx:number;id:string}>(`
    with input as (
      select (i-1)::int idx, catalog_fold(nullif(trim(r->>'article'),'')) article,
        catalog_fold(nullif(trim(r->>'name'),'')) name
      from jsonb_array_elements($1::jsonb) with ordinality as data(r,i)
    ), hits as (
      select i.idx,n.id from input i join nomenclature n on catalog_fold(trim(n.article))=i.article
        where n.deleted_at is null and not n.inactive and n.kind='good'
      union all
      select i.idx,n.id from input i join nomenclature n on catalog_fold(trim(n.name))=i.name
        where n.deleted_at is null and not n.inactive and n.kind='good'
    ), ranked as (
      select idx,id,rank() over(partition by idx order by count(*) desc) place
        from hits group by idx,id
    )
    select r.idx,n.id from (select idx,min(id::text)::uuid id from ranked where place=1 group by idx having count(*)=1) r
      join nomenclature n on n.id=r.id where n.stock_enabled for share of n
  `,[JSON.stringify(items.map(({article,name})=>({article,name})))]);
  for(const row of rows) result[row.idx]=row.id;
  return result;
}
