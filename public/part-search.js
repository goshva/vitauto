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
  if (term.length < 3) {
    select.replaceChildren(new Option('Введите от трёх символов', ''));
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    try {
      const response = await fetch('/ui/unidentified/parts?' + new URLSearchParams({ q: term }), { signal: controller.signal });
      if (!response.ok) throw Error();
      const parts = await response.json();
      if (controller.signal.aborted || !input.isConnected) return;
      select.replaceChildren(new Option(parts.length ? 'Выберите деталь' : 'Совпадений нет', ''),
        ...parts.map(part => Object.assign(new Option(catalogLabel(part)+' · '+catalogBalance(part), part.id),{disabled:!part.stockEnabled})));
    } catch {
      if (!controller.signal.aborted) select.replaceChildren(new Option('Ошибка поиска. Повторите ввод', ''));
    }
  }, 250);
  searches.set(input, { timer, controller });
});

document.addEventListener('htmx:afterRequest', event => {
  const panel = event.detail.elt;
  if (panel.id !== 'matches-panel' || !event.detail.failed || !panel.isConnected) return;
  const status = panel.querySelector('[role=status]');
  const retry = panel.querySelector('button');
  status.textContent = 'Не удалось загрузить подсказки. Ручной поиск доступен.';
  retry.hidden = false;
  retry.onclick = () => {
    retry.hidden = true;
    status.textContent = 'Ищем совпадения в каталоге…';
    htmx.trigger(panel, 'retry');
  };
});
