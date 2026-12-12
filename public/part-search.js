// Формы могут заменяться после опознания строки через HTMX.
const searches = new WeakMap();
document.addEventListener('input', event => {
  const input = event.target;
  if (!input.matches('.part-search')) return;
  const previous = searches.get(input);
  if (previous) {
    clearTimeout(previous.timer);
    previous.controller.abort();
  }
  const select = input.form.elements.nomenclatureId;
  const term = input.value.trim();
  select.replaceChildren(new Option(term ? 'Поиск…' : 'Введите запрос', ''));
  if (!term) return;
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    try {
      const response = await fetch('/ui/unidentified/parts?' + new URLSearchParams({ q: term }), { signal: controller.signal });
      if (!response.ok) throw Error();
      const parts = await response.json();
      if (controller.signal.aborted || !input.isConnected) return;
      select.replaceChildren(new Option(parts.length ? 'Выберите деталь' : 'Совпадений нет', ''),
        ...parts.map(part => new Option([part.article, part.name].filter(Boolean).join(' — '), part.id)));
    } catch {
      if (!controller.signal.aborted) select.replaceChildren(new Option('Ошибка поиска. Повторите ввод', ''));
    }
  }, 250);
  searches.set(input, { timer, controller });
});
