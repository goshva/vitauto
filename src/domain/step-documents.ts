// Документ подтверждает завершение текущего узла. Для печатных форм без
// собственной сохранённой записи подтверждением служит приложенный экземпляр.
const requirements: Record<string, [string, string?]> = {
  N1: ['Заявка клиента', 'customer'], M1: ['Заявка клиента', 'customer'],
  M4: ['Заказ поставщику', 'supplier'], M7: ['Подтверждение оплаты', 'paid'],
  K1: ['Поступление (УПД)', 'receipt'], K3: ['Сборочный лист'],
  M9: ['Задание на комплектацию'], M12: ['Отгрузочная ведомость', 'shipment'],
  K5: ['Отгрузка', 'shipment'], M15: ['Подписанный отгрузочный документ', 'signed'],
  K7: ['Подписанный отгрузочный документ', 'signed'], M16: ['Заявка на возврат', 'return'],
  M19: ['Корректировка отгрузочной ведомости'], A3: ['Подтверждённый чек'],
  G1: ['Заказ-наряд', 'work'], G3: ['Заказ-наряд', 'work'], G9: ['Комплект документов на выдачу'],
};

export function stepDocuments(nodes: string[]) {
  return [...new Map(nodes.filter(node => requirements[node]).map(node => {
    const [title, link] = requirements[node]!;
    return [title, { title, link }] as const;
  })).values()];
}
