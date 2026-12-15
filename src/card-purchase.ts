import { pool } from './db.ts';
import { stepAt } from './domain/step-move.ts';

// Менеджер работает из карточки только на участке подбора и оформления закупки.
export function purchasePoint(operation:string, process:string|null, n:number|null) {
  if (operation !== 'sale' || !process || !n) return null;
  const current = stepAt(process,n);
  if (current?.nodes.includes('M4')) return 'M4';
  if (current?.nodes.includes('M13')) return 'M13';
  if (current?.nodes.includes('M2') && stepAt(process,n+1)?.nodes.includes('M4')) return 'M2';
  return null;
}

export function canOrderAt(point:ReturnType<typeof purchasePoint>) {
  return point === 'M4' || point === 'M13';
}

export async function cardPurchase(facts:Record<string,string|null>, status:string) {
  const item = { name:facts.item, article:facts.article, quantity:facts.qty };
  if (facts.order_id) return { ...item, number:facts.order_number, state:facts.supplier_state };
  if (status !== 'ordered' || !facts.item || !(Number(facts.qty)>0))
    return { ...item, error:'Проверьте статус «Заказан», номенклатуру и количество.' };
  const { rows } = await pool.query<{id:string;name:string}>(
    'select id,name from counterparty where is_supplier and not inactive and deleted_at is null order by name,id');
  return { ...item, suppliers:rows, selected:facts.vendor };
}
