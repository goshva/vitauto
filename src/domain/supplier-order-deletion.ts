import { SUPPLIER_ORDER_STATES, type SupplierOrderStatus } from './supplier-order-state.ts';

export function deletionDenial(status: string, role: string, number: string) {
  if (status === 'new' || (status === 'closed' && role === 'admin')) return null;
  if (status === 'closed') return {
    status: 403, code: 'forbidden',
    message: `Закрытый заказ ${number} может удалить только администратор.`,
  } as const;
  const title = SUPPLIER_ORDER_STATES[status as SupplierOrderStatus]?.title ?? status;
  return {
    status: 409, code: 'bad_transition',
    message: `Удалить можно черновик, а закрытый — только администратору. Заказ ${number} в состоянии «${title}». `
      + 'Удаление в других состояниях требует отдельного решения владельца.',
  } as const;
}

// Приоритет сохранения заявки при неизвестной операции у старых строк.
export function keepCustomerDemand(line: { customer_order_id: string | null; operation: string | null }) {
  return line.customer_order_id !== null && line.operation !== 'purchase';
}

export function supplierOrderDeleted(previousStatus: string, lines: unknown, releasedLines: number,
  reservedReleased: number, retainedLineIds: string[]) {
  const snapshot = lines ?? [];
  if (!Array.isArray(snapshot) || snapshot.length !== releasedLines)
    throw new Error('Состав заказа изменился при удалении');
  return {
    event: 'SupplierOrderDeleted', schemaVersion: 1, previousStatus,
    lines: snapshot, releasedLines, reservedReleased, retainedLineIds,
  };
}
