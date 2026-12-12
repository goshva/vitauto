// Карточка живёт вне заменяемой HTMX-панели. Новое открытие всегда читает текущую версию.
(() => {
  const dialog = document.querySelector('#line-card');
  if (!dialog) return;
  const message = dialog.querySelector('.card-message');
  const fields = dialog.querySelector('.card-fields');
  const title = dialog.querySelector('h2');
  const partsToggle = dialog.querySelector('.card-parts-toggle');
  const partsList = dialog.querySelector('#card-parts');
  partsToggle.onclick = () => {
    partsList.hidden = !partsList.hidden;
    partsToggle.setAttribute('aria-expanded', String(!partsList.hidden));
  };
  function showParts(parts) {
    partsList.replaceChildren();
    let total = 0;
    let known = true;
    for (const part of parts) {
      const qty = Number(String(part.quantity).replace(',', '.'));
      const hasQty = part.quantity != null && String(part.quantity).trim() !== '' && Number.isFinite(qty);
      if (hasQty) total += qty;
      else known = false;
      const item = document.createElement('li');
      item.textContent = [part.name, part.article, hasQty ? [qty.toLocaleString('ru-RU'), part.unit].filter(Boolean).join(' ') : 'Количество не указано'].filter(Boolean).join(' · ');
      partsList.append(item);
    }
    partsToggle.textContent = known ? 'Деталей: ' + total.toLocaleString('ru-RU') : 'Позиций деталей: ' + parts.length;
    partsToggle.hidden = false;
    partsToggle.disabled = !parts.length;
  }
  let currentId, version, dirty, saving;
  const stateText = {
    NULL_VALUE:'Не заполнено', RESTRICTED_VALUE:'Доступ ограничен',
    SOURCE_NOT_IMPLEMENTED:'Источник не подключён', SOURCE_UNAVAILABLE:'Источник недоступен',
  };
  function display(cell) {
    if (cell.value == null) return stateText[cell.state] ?? '—';
    if (typeof cell.value === 'boolean') return cell.value ? 'Да' : 'Нет';
    return String(cell.value);
  }
  async function load(id) {
    const response = await fetch('/ui/lines/' + encodeURIComponent(id) + '/card');
    if (!response.ok) throw Error('Не удалось загрузить строку. Обновите страницу.');
    const card = await response.json();
    if (id !== currentId || !dialog.open) return;
    version = card.version;
    showParts(card.parts);
    title.textContent = [card.number || 'Строка заказа',card.process && card.process + ' · шаг ' + card.step].filter(Boolean).join(' / ');
    fields.replaceChildren();
    for (const cell of card.cells) {
      const row = document.createElement('div');
      row.className = 'card-line';
      const label = document.createElement(cell.field ? 'label' : 'span');
      label.textContent = cell.title;
      row.append(label);
      if (cell.field) {
        const form = document.createElement('form');
        form.dataset.field = cell.field;
        const input = document.createElement('input');
        input.name = 'value';
        input.id = 'card-input-' + cell.field;
        label.htmlFor = input.id;
        input.type = cell.editor === 'checkbox' ? 'checkbox' : cell.editor === 'number' ? 'number' : 'text';
        if (input.type === 'number') input.step = 'any';
        input.checked = cell.value === true;
        input.value = cell.value ?? '';
        const button = document.createElement('button');
        button.textContent = 'Сохранить';
        button.setAttribute('aria-label','Сохранить поле «' + cell.title + '»');
        form.append(input,button);
        row.append(form);
      } else {
        const value = document.createElement('span');
        value.textContent = (cell.demo ? 'Демо · ' : '') + display(cell);
        row.append(value);
      }
      fields.append(row);
    }
  }
  document.addEventListener('click', async event => {
    const open = event.target.closest('.open-line-card');
    if (!open) return;
    currentId = open.dataset.line;
    dirty = false;
    partsToggle.hidden = true;
    partsToggle.setAttribute('aria-expanded', 'false');
    partsList.hidden = true;
    fields.replaceChildren();
    title.textContent = 'Карточка строки';
    message.textContent = 'Загрузка…';
    dialog.showModal();
    try { await load(currentId); message.textContent = ''; }
    catch (error) { message.textContent = error.message; }
  });
  dialog.querySelector('[data-card-close]').onclick = () => { if (!saving) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    currentId = null;
    if (dirty) document.querySelector('#lines-filter')?.requestSubmit();
  });
  fields.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    const form = event.target;
    const input = form.elements.value;
    const value = input.type === 'checkbox' ? input.checked : input.value || null;
    saving = true;
    message.textContent = 'Сохранение…';
    try {
      const response = await fetch('/lines/' + encodeURIComponent(currentId),{
        method:'PATCH', headers:{'Content-Type':'application/json','If-Match':String(version)},
        body:JSON.stringify({field:form.dataset.field,value}),
      });
      if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить поле.');
      dirty = true;
      // Перечитать вычисляемые значения, сохранив черновики в остальных полях.
      const drafts = new Map();
      for (const other of fields.querySelectorAll('form')) {
        const el = other.elements.value;
        if (other !== form && el.dataset.changed) drafts.set(other.dataset.field,[el.value,el.checked]);
      }
      await load(currentId);
      for (const other of fields.querySelectorAll('form')) {
        const draft = drafts.get(other.dataset.field);
        if (!draft) continue;
        const el = other.elements.value;
        [el.value,el.checked] = draft;
        el.dataset.changed = 'true';
      }
      message.textContent = 'Поле сохранено.';
    } catch (error) { message.textContent = error.message; }
    finally { saving = false; }
  });
  fields.addEventListener('input', event => { event.target.dataset.changed = 'true'; });
})();
