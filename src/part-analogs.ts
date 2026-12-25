import { pool } from './db.ts';

// Expand only one hop from an identified product. A shared cross-article
// alone is not evidence that the other groups of its members also match.
const active = "deleted_at is null and not inactive and kind='good'";
// Текстовые категории вроде «Масло моторное» не подтверждают взаимозаменяемость.
// Проверяем исходное значение, оставляя индексируемое сравнение part_key без изменений.
const hits = `
  select n.*, case
    when catalog_fold(trim(article))=catalog_fold($1) then 1
    when part_key(article)=part_key($1) then 2
    when code=$1 then 3
    when part_key(manufacturer_article)=part_key($1) then 4
    when part_key(additional_article)=part_key($1) then 5
    when part_key(ext_code)=part_key($1) then 6
    when analog_code=$1 then 11 else 12 end priority
  from nomenclature n where ${active} and (
    part_key(article)=part_key($1) or part_key(manufacturer_article)=part_key($1)
    or part_key(additional_article)=part_key($1) or part_key(ext_code)=part_key($1)
    or code=$1 or ($1 ~ '[0-9]' and (analog_code=$1 or part_key(cross_article)=part_key($1))))
  order by priority,id limit 100`;

const reasons = ['Исходная позиция','Точный артикул','Совпадение без разделителей',
  'Внутренний код','Артикул производителя','Дополнительный артикул','Код поставщика',
  'Прямой аналог','Обратная ссылка','Общий код аналога','Общий кросс-артикул',
  'Код аналога','Кросс-артикул'];

function ranked(seed:string) {
  return `
    with seeds as materialized (${seed}), candidates as (
      select id,priority,null::text via,null::text source_cross from seeds
      union all
      select x.id,x.priority,s.article,x.match_cross from seeds s
      cross join lateral (
        select n.id,case when part_key(n.cross_article)=part_key(s.article)
          then n.cross_article else s.cross_article end match_cross,case
          when s.priority=0 and catalog_fold(trim(n.article))=catalog_fold(trim(s.article)) then 1
          when s.priority=0 and part_key(n.article)=part_key(s.article) then 2
          when n.id=s.analog_id or n.code=nullif(s.analog_code,'') then 7
          when n.analog_id=s.id or n.analog_code=nullif(s.code,'') then 8
          when s.analog_code ~ '[0-9]' and n.analog_code=s.analog_code then 9 else 10 end priority
        from nomenclature n where ${active} and n.id<>s.id and (
          (s.priority=0 and part_key(n.article)=part_key(s.article))
          or n.id=s.analog_id or n.code=nullif(s.analog_code,'')
          or n.analog_id=s.id or n.analog_code=nullif(s.code,'')
          or (s.analog_code ~ '[0-9]' and n.analog_code=s.analog_code)
          or (s.cross_article ~ '[0-9]' and (
            part_key(n.cross_article)=part_key(s.cross_article)
            or part_key(n.article)=part_key(s.cross_article)))
          or (s.article ~ '[0-9]' and part_key(n.cross_article)=part_key(s.article)))
        order by priority,n.stock_enabled desc,n.id limit 100
      ) x where s.priority<=6 or (s.priority=13 and not s.stock_enabled)
    ), best as (
      select distinct on (id) * from candidates order by id,priority,via
    )`;
}

export function relatedLines(slot:number) {
  return `id in (${ranked(hits).replaceAll('$1', '$'+slot)}
    select l.id from line l join best on best.id=l.nomenclature_id)`;
}

export async function findParts(query: string, id?: string, textIds?:string[]) {
  const seed = textIds ? `select n.*,13 priority from nomenclature n where id=any($1::uuid[]) and ${active}` : id ? `select n.*,0 priority from nomenclature n where id=$1::uuid and ${active}` : hits;
  const {rows} = await pool.query(`${ranked(seed)}
    select n.id,n.name,n.full_name as "fullName",n.article,n.code,b.name brand,
      n.stock_enabled as "stockEnabled",u.name unit,coalesce(s.on_hand,0) as "onHand",
      coalesce(s.free,0) as available,h.priority,h.via,
      case when h.priority=10 then h.source_cross end as "sourceCross",
      case when h.priority=10 then h.via end as "sourceArticle",
      case h.priority when 4 then n.manufacturer_article when 5 then n.additional_article
        when 6 then n.ext_code when 9 then n.analog_code when 10 then n.cross_article
        when 11 then n.analog_code when 12 then n.cross_article end detail
    from best h join nomenclature n on n.id=h.id
    left join brand b on b.id=n.brand_id and b.deleted_at is null
    left join unit u on u.id=coalesce(n.package_unit_id,n.unit_id)
    left join lateral (select sum(on_hand) on_hand,sum(on_hand-reserved) free
      from stock_balance where nomenclature_id=n.id) s on true
    order by case when h.priority<=6 then h.priority else 7 end,
      n.stock_enabled desc, (coalesce(s.free,0)>0) desc,h.priority,n.name,n.id limit 100`, [textIds ?? id ?? query]);
  return rows.map(({priority,via,detail,...part})=>({...part,priority,
    reason:[reasons[priority] || 'Поиск по тексту',[6,9,11].includes(priority)?null:detail,via && 'через '+via].filter(Boolean).join(' · ')}));
}
