import { pool } from './db.ts';
import { physicalSupplier } from './supplier-draft.ts';
import { stepAt } from './domain/step-move.ts';

// Менеджер работает из карточки только на участке подбора и оформления закупки.
export function purchasePoint(operation:string, process:string|null, n:number|null) {
  if (operation !== 'sale' || !process || !n) return null;
  const current = stepAt(process,n);
  if (current?.nodes.includes('M4')) return 'M4';
  if (current?.nodes.includes('M2') && (stepAt(process,n+1)?.nodes.includes('M4') || process==='virtual_buy')) return 'M2';
  return null;
}

export async function cardPurchase(facts:Record<string,string|null>, row:{
  status:string; supplier:string|null; costPrice:string|null; costSum:string|null;
}) {
  const item = { name:facts.item, article:facts.article, quantity:facts.qty };
  if (facts.order_id) return { ...item, number:facts.order_number, state:facts.supplier_state };
  if (row.status !== 'ordered' || !facts.item || !(Number(facts.qty)>0))
    return { ...item, error:'Проверьте статус «Заказан», номенклатуру и количество.' };
  const { rows } = await pool.query<{id:string;name:string}>(
    `select id,name from counterparty cp where ${physicalSupplier} order by name,id`);
  return { ...item, suppliers:rows, selected:facts.vendor, supplierName:row.supplier,
    costPrice:row.costPrice, costSum:row.costPrice == null ? null : row.costSum };
}
