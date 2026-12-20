import { pendingMessage } from './zone-tasks.ts';
import type {Context} from 'hono';
import {logReserve} from './line-reservation.ts';
import type { PoolClient } from 'pg';
import { addMove, availableFor, lockNomenclatures, reservedOf } from './stock-moves.ts';
import { activeHolds, allocate } from './reservation-ledger.ts';

// СКЛАДСКИЕ ОПЕРАЦИИ ДОКУМЕНТОВ: отгрузка и возврат.
//
// Вынесены из обработчиков, чтобы у остатка была ОДНА логика на оба документа и чтобы
// обработчики оставались короткими (архитектурный гейт: файл ≤ 200 строк).
//
// ПОЧЕМУ ЭТО ВАЖНО. До этой правки движения создавались только приёмкой, списанием по
// наряду и ручным движением: отгрузка и возврат меняли состояния, но не остаток
// (находка D6 аудита). Из-за этого себестоимость продаж не списывалась, а в остатках
// появлялись отрицательные значения.

/** Списать товар по отгрузке. Возвращает число списанных строк или причину отказа. */
export async function shipStock(
  client: PoolClient, shipmentId: string, number: string, authorId?: string|null, cells?:string[], context?:Context,
): Promise<{ moved: number; denial: string | null }> {
  const rows = await client.query<{
    id: string; nomenclature_id: string | null; quantity: string | null;
    warehouse_id: string | null; cell_id: string | null; batch_id: string | null;
  }>(
    `select id, nomenclature_id, quantity, warehouse_id, cell_id, batch_id
       from line where shipment_doc_id = $1 and not deleted order by id for update`,
    [shipmentId],
  );

  if ((await client.query('select 1 from zone_task where line_id=any($1::uuid[]) and done_at is null',
    [rows.rows.map(l=>l.id)])).rowCount) return { moved:0,denial:pendingMessage };
  const pendingReturn=await client.query(`select 1 from return_item i join return_order d on d.id=i.return_id
    join line x on x.id=i.line_id where d.kind='supplier' and d.source_return_id is null
    and d.status='accepted' and d.deleted_at is null and (x.id=any($1::uuid[]) or
      (x.operation='purchase' and x.parent_line_id=any($1::uuid[]))) limit 1`,[rows.rows.map(l=>l.id)]);
  if(pendingReturn.rowCount)return {moved:0,denial:'По строке оформлен возврат поставщику. Сначала завершите передачу.'};
  // ПРОВЕРКА ИДЁТ ПО НОМЕНКЛАТУРЕ, А НЕ ПО СТРОКЕ.
  //
  // Дефект: строки проверялись независимо, каждая — против одного и того же свободного
  // остатка. Две строки по 6 при остатке 10 проходили обе, и суммарно списывалось 12.
  // Теперь потребность складывается по номенклатуре, и сравнивается СУММА.
  //
  // Доступное = свободный остаток + резервы ИМЕННО ЭТИХ строк (чужой резерв как
  // доступный не считается: он держит товар под другой заказ).
  const demand = new Map<string, number>();
  const credit = new Map<string, number>();

  // Блокировки в едином (сортированном) порядке — задача 4.
  await lockNomenclatures(client, rows.rows.map((l) => l.nomenclature_id).filter((x): x is string => Boolean(x)));

  for (const line of rows.rows) {
    if (!line.nomenclature_id) continue;
    demand.set(line.nomenclature_id, (demand.get(line.nomenclature_id) ?? 0) + Number(line.quantity ?? 0));
    credit.set(line.nomenclature_id,
      (credit.get(line.nomenclature_id) ?? 0) + (await reservedOf(client, line.id)));
  }

  for (const [nomenclatureId, need] of demand) {
    const free = await availableFor(client, nomenclatureId);
    const own = credit.get(nomenclatureId) ?? 0;
    if (need > free + own) {
      // Ни одного движения не создано: отказ до записи, транзакция откатывается целиком.
      return { moved: 0, denial: `Нельзя отгрузить ${need}: доступно ${free + own} `
        + `(свободно ${free}, резерв этих строк ${own}). Проверьте приёмку и резервы.` };
    }
  }
  for (const line of rows.rows) {
    if (!line.nomenclature_id) continue;
    await client.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [line.nomenclature_id]);
    const qty = Number(line.quantity ?? 0);
    const free = await availableFor(client, line.nomenclature_id);
    const own = await reservedOf(client, line.id);
    const usable = free + own;
    if (qty > usable) {
      return { moved: 0, denial: `Нельзя отгрузить ${qty}: доступно ${usable} `
        + `(свободно ${free}, резерв строки ${own}). Проверьте приёмку и резервы.` };
    }
  }

  for (const line of rows.rows) {
    if (!line.nomenclature_id) continue;
    const holds = await activeHolds(client,line.nomenclature_id,line.id);
    let remaining = Math.round(Number(line.quantity)*1000);
    for(const h of holds) {
      if(cells && (!h.cellId || !cells.includes(h.cellId)))
        return {moved:0,denial:'Резерв вне выбранной зоны. Сначала выполните перемещение.'};
      const units=Math.round(Number(h.qty)*1000);
      if(units>remaining || !h.owner) return { moved:0,denial:'Проверьте количество и владельца резерва.' };
      const at={...h,nomenclatureId:line.nomenclature_id,quantity:h.qty,authorId};
      await addMove(client,{...at,kind:'unreserve',comment:'Резерв закрыт отгрузкой'});
      if(h.warehouseId || h.cellId || h.batchId) {
        await addMove(client,{...at,kind:'expense',comment:'Отгрузка '+number});
        remaining-=units;
      }
    }
    if(remaining>0) await allocate(client,line.nomenclature_id,line.id,remaining/1000,authorId??null,'expense','Отгрузка '+number,cells);
    if(context && holds.length)await logReserve(context,client,line.id,
      holds.reduce((n,h)=>n+Math.round(Number(h.qty)*1000),0)/1000,0,'Резерв закрыт отгрузкой '+number);
  }

  return { moved: rows.rowCount ?? 0, denial: null };
}

/** Приход по возврату. Повторный приход невозможен: вызывается из перехода в `accepted`. */
export async function returnStock(
  client: PoolClient, returnId: string, number: string,actor?:string|null,
): Promise<number> {
  const rows = await client.query<{
    id: string; nomenclature_id: string | null; quantity: string | null;
    warehouse_id: string | null; cell_id: string | null; batch_id:string|null;
  }>(
    `select l.id, l.nomenclature_id, coalesce(ri.quantity,l.quantity) quantity, l.warehouse_id, l.cell_id, l.batch_id
       from line l left join return_item ri on ri.return_id=l.return_id and ri.line_id=l.id
       where l.return_id = $1 and not l.deleted order by l.id for update of l`,
    [returnId],
  );

  // БЛОКИРОВКИ В ЕДИНОМ ПОРЯДКЕ (задача 4): набор номенклатур сортируется,
  // поэтому взаимная блокировка с отгрузкой и резервом невозможна.
  await lockNomenclatures(client, rows.rows.map((l) => l.nomenclature_id).filter((x): x is string => Boolean(x)));

  let moved = 0;
  for (const line of rows.rows) {
    // НОМЕНКЛАТУРА ОБЯЗАТЕЛЬНА: без неё приход не к чему привязать, и документ
    // не должен переходить в «принят» (задача 3). Отказ до любых движений.
    if (!line.nomenclature_id) return -3;

    // ПРЕДЕЛ ВОЗВРАТА — ФАКТИЧЕСКИ ОТГРУЖЕННОЕ ЗА ВЫЧЕТОМ ПРЕДЫДУЩИХ ВОЗВРАТОВ.
    //
    // Проверяется по ДВИЖЕНИЯМ, а не по состоянию документа: расход `expense` — это
    // факт, что товар уехал, а состояние можно поставить и вручную. Нет расхода —
    // принимать нечего (задача 3 спринта).
    //
    // Блокировка по строке: две одновременные приёмки возвратов по одной исходной
    // строке выстраиваются в очередь и не могут создать два прихода.
    await client.query(`select pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [line.id]);
    const shipped = await client.query<{ a: string }>(
      `select coalesce(sum(quantity), 0)::text as a from stock_move
        where line_id = $1 and kind = 'expense'`, [line.id]);
    const returned = await client.query<{ a: string }>(
      `select coalesce(sum(quantity), 0)::text as a from stock_move
        where line_id = $1 and kind = 'return'`, [line.id]);
    const shippedQty = Number(shipped.rows[0]!.a);
    const returnedQty = Number(returned.rows[0]!.a);
    if (shippedQty <= 0) {
      return -1; // по строке нет фактического расхода: товар не отгружали
    }
    if (returnedQty + Number(line.quantity ?? 0) > shippedQty) {
      return -2; // возврат сверх отгруженного (или повторный)
    }
  }
  for (const line of rows.rows) {
    if (!line.nomenclature_id) continue;
    await addMove(client, { nomenclatureId: line.nomenclature_id, kind: 'return',authorId:actor,
      quantity: line.quantity ?? 0, warehouseId: line.warehouse_id, cellId: line.cell_id,
      batchId:line.batch_id, lineId: line.id, comment: `Возврат ${number} принят на склад (K6)` });
    moved++;
  }
  return moved;
}
