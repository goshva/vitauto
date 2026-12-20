import {Problem} from './problem.ts';
import type { PoolClient } from 'pg';
import { availableFor, lockNomenclatures } from './stock-moves.ts';
import { allocate } from './reservation-ledger.ts';

// РЕЗЕРВ ФАКТИЧЕСКИ ДОСТУПНОГО КОЛИЧЕСТВА (ФТ v11, находки D1 и D2).
//
// Было: переход в «Резерв» менял только состояние строки. Резерв не сверялся с остатком
// (можно было «зарезервировать» 99 шт при нулевом остатке), доступное количество не
// уменьшалось, а недостающее количество нигде не выделялось, и кнопки
// «Резервировать доступное» не существовало вовсе.
//
// Стало: одна функция на оба входа (`POST /lines/transition {to:reserve}` и
// `POST /supply/available`). Она
//   1. считает свободный остаток номенклатуры (`available = on_hand − reserved`);
//   2. резервирует доступную часть движением `reserve` — остаток становится меньше;
//   3. недостающее выделяет ОТДЕЛЬНОЙ строкой дозаказа со ссылкой на исходную;
//   4. возвращает счётчики, чтобы вызывающий показал результат оператору.
//
// При нулевом остатке остаётся единственная строка с признаком to_order.
// Новое распределение имеет смысл только после пополнения запаса.

export interface ReserveRow {
  id: string;
  nomenclature_id: string | null;
  quantity: string | null;
  status: string;
}

export interface ReserveResult {
  /** Строк, у которых что-то ушло в резерв. */
  reserved: number;
  /** Сколько всего зарезервировано. */
  reservedQty: number;
  /** Созданных строк дозаказа. */
  backordered: number;
  /** Идентификаторы строк дозаказа. */
  backorderIds: string[];
  /** Строки, которые не удалось обработать, с причиной. */
  skipped: string[];
}

/** Зарезервировать доступное по строкам. Вызывается ВНУТРИ транзакции вызывающего. */
export async function reserveAvailable(
  client: PoolClient,
  rows: ReserveRow[],
  authorId: string | null,
  maxPerRow?: number,
  zoneId?:string,
): Promise<ReserveResult> {
  const out: ReserveResult = { reserved: 0, reservedQty: 0, backordered: 0, backorderIds: [], skipped: [] };

  // Блокировки в едином порядке на весь набор — задача 4.
  await lockNomenclatures(client, rows.map((l) => l.nomenclature_id).filter((x): x is string => Boolean(x)));

  const cells=zoneId ? (await client.query<{id:string}>(`
    select c.id from storage_cell c join warehouse_zone z on z.id=c.zone_id
      join warehouse w on w.id=c.warehouse_id
    where z.id=$1 and z.predefined and not z.inactive and z.deleted_at is null
      and not w.inactive and w.deleted_at is null and not c.blocked and not c.inactive and c.deleted_at is null
    order by c.id for share of c,z,w`,[zoneId])).rows.map(c=>c.id) : undefined;
  if(cells && !cells.length) throw new Problem(409,'invalid_zone','В зоне нет доступных ячеек.');
  for (const line of rows) {
    if (!line.nomenclature_id) {
      out.skipped.push(`${line.id}: нет номенклатуры — резервировать нечего`);
      continue;
    }
    const want = Number(line.quantity ?? 0);
    if (!(want > 0)) {
      out.skipped.push(`${line.id}: количество ${line.quantity ?? 0}`);
      continue;
    }

    let free = await availableFor(client, line.nomenclature_id);
    if(cells) {
      const result=await client.query(`select coalesce(sum(s.on_hand-s.reserved),0) as free
        from stock_balance s join storage_cell c on c.id=s.cell_id and c.warehouse_id=s.warehouse_id
        where s.nomenclature_id=$1 and c.id=any($2::uuid[])`,[line.nomenclature_id,cells]);
      free=Math.min(free,Number(result.rows[0].free));
      if(free<=0) throw new Problem(409,'empty_zone','В выбранной зоне не осталось свободного товара.');
    }
    const take = Math.max(0, Math.min(want, free, maxPerRow ?? want));

    if (take > 0) {
      const used=await allocate(client,line.nomenclature_id,line.id,take,authorId,'reserve','Резерв под заказ (M3)',cells);
      await applyPlace(client,line.id,used,zoneId);
      out.reserved += 1;
      out.reservedQty += take;
      // Состояние «Резерв» ставится строке: зарезервированная часть идёт по процессу
      // дальше (комплектация → отгрузка). Частичность видна по строке дозаказа и в
      // комментарии — отдельного состояния «частично зарезервировано» в модели нет,
      // и вводить его значило бы менять карту процессов.
      await client.query(
        `update line set status = 'reserve', to_order=false, version = version + 1, updated_at = now() where id = $1`,
        [line.id],
      );
    }

    if (!take) {
      const changed=await client.query('update line set to_order=true, version=version+1,updated_at=now() where id=$1 and not to_order',[line.id]);
      if(changed.rowCount){out.backordered++;out.backorderIds.push(line.id);}
      continue;
    }
    if (take < want) {
      const rest = Math.round((want-take)*1000)/1000;
      const created = await client.query<{ id: string }>(
        `insert into line (customer_order_id, operation, status, quantity, order_date,
                           nomenclature_id, customer_id, contract_id, supplier_id,
                           sale_price, rrc, coefficient, cost_price, extra_flag,
                           comment, parent_line_id, urgency, territory, author_id, to_order,internal_order_number,process_id,process_step,warehouse_id)
         select customer_order_id, operation, 'new', $2, order_date,
                nomenclature_id, customer_id, contract_id, supplier_id,
                sale_price, rrc, coefficient, cost_price, extra_flag,
                comment, id, urgency, territory, author_id, true,internal_order_number,process_id,process_step,null
           from line where id = $1 and not deleted
          returning id`,
        [line.id,rest],
      );
      const backorderId = created.rows[0]!.id;

      // Заявка клиента переносится в строку дозаказа: иначе дефицит потерял бы
      // «как написал клиент» и на рабочем месте сопоставления его было бы не узнать.
      await client.query(
        `insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate)
         select $1, client_order_number, fact_name, $2, fact_article, fact_unit, vehicle_plate
           from line_fact where id = $3`,
        [backorderId, String(rest), line.id],
      );
      await client.query(`insert into line_mark (id, marked) values ($1, false)`, [backorderId]);

      await client.query(`insert into line_order_part(line_id,part_no,inherited_key)
        select $1,part_no,order_key from line_order_scope where id=$2`,[backorderId,line.id]);
      await client.query('update line set quantity=$2 where id=$1',[line.id,take]);
      out.backordered += 1;
      out.backorderIds.push(backorderId);
    }
    // Сначала копируем дефицит на исходном маршруте. На M3 уходит только резерв.
    await routeReservedLine(client,line.id);
  }

  return out;
}

export async function routeReservedLine(db:PoolClient,id:string) {
  await db.query(`update line set process_id='stock',process_step=4
    where id=$1 and operation='sale' and status='reserve'
      and process_id in ('happy','stock') and process_step=3`,[id]);
}

async function applyPlace(db:PoolClient,id:string,used:Awaited<ReturnType<typeof allocate>>,zoneId?:string) {
  const first=used[0];
  if(!first)return;
  const warehouse=used.every(p=>p.warehouseId===first.warehouseId)?first.warehouseId:null;
  const cell=warehouse && used.every(p=>p.cellId===first.cellId)?first.cellId:null;
  await db.query(`update line set zone_id=coalesce($2::uuid,(select zone_id from storage_cell where id=$4)),
    warehouse_id=$3,cell_id=$4,batch_id=$5 where id=$1`,
    [id,zoneId??null,warehouse,cell,used.length===1?first.batchId:null]);
}

/**
 * РУЧНОЙ РЕЗЕРВ по решению менеджера (ФТ v10).
 *
 * Отличие от `reserveAvailable`: здесь НЕТ раздвоения. Если доступного количества не
 * хватает — отказ; частичный резерв с дозаказом делает отдельное действие
 * `POST /supply/available`. Так две кнопки не подменяют друг друга.
 *
 * ПРАВИЛО ВЛАДЕЛЬЦА: строка БЕЗ номенклатуры зарезервирована быть не может — движения
 * не создаётся, состояние не меняется, причина называется словами, строка остаётся
 * доступной для сопоставления и после него резервируется как обычно.
 */
export async function reserveManual(
  client: PoolClient,
  line: { id: string; name: string; nomenclature_id: string | null; quantity: string | null },
  authorId: string | null,
): Promise<{ ok: boolean; reservedQty: number; reason: string | null }> {
  if (!line.nomenclature_id) {
    return { ok: false, reservedQty: 0,
      reason: `${line.name}: номенклатура не сопоставлена — резервировать нечего. `
        + 'Сопоставьте позицию и повторите.' };
  }
  const want = Number(line.quantity ?? 0);
  if (!(want > 0)) {
    return { ok: false, reservedQty: 0, reason: `${line.name}: количество ${line.quantity ?? 0}` };
  }

  // Та же блокировка, что и в частичном резерве: чтение остатка и запись движения
  // должны быть неразрывны, иначе два менеджера зарезервируют один товар.
  await client.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [line.nomenclature_id]);
  const free = await availableFor(client, line.nomenclature_id);
  if (want > free) {
    return { ok: false, reservedQty: 0,
      reason: `${line.name}: нужно ${want}, свободного остатка ${free} — `
        + 'используйте «Резервировать доступное»' };
  }

  const used=await allocate(client,line.nomenclature_id,line.id,want,authorId,'reserve','Резерв под заказ (M3)');
  await applyPlace(client,line.id,used);
  await client.query(
    `update line set status = 'reserve', to_order=false, version = version + 1, updated_at = now() where id = $1`,
    [line.id],
  );
  return { ok: true, reservedQty: want, reason: null };
}
