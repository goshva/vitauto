const shortDate = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Moscow',
});

export function displayValue(id: string, value: unknown): unknown {
  if (!id.endsWith('_date')) return value;
  if (typeof value !== 'string' && !(value instanceof Date)) return value;
  if (typeof value === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(value)) return value;
  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? value : shortDate.format(date);
}
