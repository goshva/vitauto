function catalogLabel(part) {
  const name = part.fullName || part.name;
  return [name, part.article && !name.includes(part.article) ? part.article : '', part.brand].filter(Boolean).join(' · ');
}

function catalogBalance(part, current = false) {
  const format = value => [Number(value).toLocaleString('ru-RU'), part.unit].filter(Boolean).join(' ');
  const balance = part.stockEnabled
    ? 'Остаток '+format(part.onHand)+' · Доступно '+format(part.available)
    : 'Без складского учёта · привязка недоступна';
  return [current ? 'Текущая позиция' : part.reason, balance].filter(Boolean).join(' · ');
}
