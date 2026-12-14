// Карточка живёт вне заменяемой HTMX-панели. Новое открытие всегда читает текущую версию.
(() => {
  const dialog = document.querySelector('#line-card');
  let boundPart = null;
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
  function shipmentForm({linked,options}) {
    const form = document.createElement('form');
    form.className = 'shipment-editor';
    form.innerHTML = `<label class="shipment-options">Отгрузка заказа
      <select name="document"><option value="">Новая отгрузка</option></select></label>
      <label>Дата отгрузки<input name="shipment_date" type="date" required></label>
      <label>Номер отгрузки<input name="shipment_number" maxlength="100" required placeholder="Введите номер"></label>
      <small></small><button type="submit" aria-label="Сохранить отгрузку"><svg class="action-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8"/></svg></button>`;
    const select = form.elements.document;
    const date = form.elements.shipment_date;
    const number = form.elements.shipment_number;
    const hint = form.querySelector('small');
    const button = form.querySelector('button');
    for (const doc of options) {
      select.add(new Option(doc.number + ' · ' + doc.date.split('-').reverse().join('.'),doc.id));
    }
    form.querySelector('.shipment-options').hidden = !!linked || !options.length;
    const selected = () => linked || options.find(d=>d.id===select.value);
    const draft = {date:'',number:''};
    date.oninput = () => { draft.date=date.value; };
    number.oninput = () => { draft.number=number.value; };
    select.onchange = () => {
      const doc = selected();
      date.value = doc?.date ?? draft.date;
      number.value = doc?.number?.trim() || draft.number;
      date.readOnly = !!doc;
      number.readOnly = !!doc && !linked;
      lineWarnings.label(button, linked ? 'shipment.number' : doc ? 'shipment.link' : 'shipment.create',
        linked ? 'Сохранить номер' : doc ? 'Привязать отгрузку' : 'Создать черновик');
      hint.textContent = linked ? 'Номер изменится у всех строк документа (' + linked.affected + ').'
        : doc ? 'Строка войдёт в выбранный черновик.' : 'Будет создан черновик для этой строки.';
    };
    select.onchange();
    form.onsubmit = async event => {
      event.preventDefault();
      event.stopPropagation();
      if (saving) return;
      if (fields.querySelector('.line-services[data-changed]')) {
        message.textContent='Сначала сохраните выбранные услуги.';
        return;
      }
      const doc = selected();
      const data = {number:number.value.trim(),date:date.value,shipmentId:doc?.id,shipmentVersion:doc?.version,confirmed:true};
      if (!data.number) { number.focus(); return; }
      if (!await lineWarnings.ask(button, button.dataset.actionLabel + '?',
        linked ? 'Без номера' : 'Нет привязки', data.number + ' от ' + data.date.split('-').reverse().join('.'),
        hint.textContent, 'Статус и остатки не изменятся.')) return;
      saving = true;
      button.disabled = true;
      try {
        const response = await fetch('/ui/lines/' + encodeURIComponent(currentId) + '/shipment',{
          method:'POST', headers:{'Content-Type':'application/json','If-Match':String(version)},body:JSON.stringify(data),
        });
        if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить отгрузку.');
        dirty = true;
        await reloadKeepingDrafts(form);
        message.textContent = 'Отгрузка сохранена.';
      } catch (error) { message.textContent = error.message; }
      finally { saving=false; button.disabled=false; }
    };
    return form;
  }
  async function load(id) {
    const url = '/ui/lines/' + encodeURIComponent(id) + '/card';
    const get = () => fetch(url,{headers:{Accept:'application/json'},cache:'no-store'});
    let response = await get().catch(() => null);
    if (!response || [502,503,504].includes(response.status)) response = await get();
    if (response.status === 401 || response.redirected && new URL(response.url).pathname === '/login')
      throw Error('Сеанс завершён. Войдите в систему повторно.');
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw Error(problem?.message || (response.status===403 ? 'Нет доступа к строке.' :
        response.status===404 ? 'Строка не найдена или удалена.' : 'Ошибка загрузки строки (HTTP '+response.status+').'));
    }
    const card = await response.json();
    if (id !== currentId || !dialog.open) return;
    version = card.version;
    showParts(card.parts);
    const comparison = dialog.querySelector('.card-comparison');
    comparison.replaceChildren();
    comparison.hidden = !card.comparison;
    if (card.comparison) {
      for (const [label,values] of [['Заявка клиента (ФАКТ)',card.comparison.client],['Наша номенклатура',card.comparison.internal]]) {
        const row = document.createElement('div'), title = document.createElement('strong');
        title.textContent = label;
        row.append(title,document.createTextNode(values.filter(Boolean).join(' · ') || 'Не сопоставлена'));
        comparison.append(row);
      }
    }
    const send = async (path, body, file) => {
      if (saving || card.id !== currentId || version !== card.version) return;
      if (fields.querySelector(body.serviceIds?'[data-changed]:not(.line-services)':'[data-changed]')) {
        message.textContent = 'Сначала сохраните изменения полей или заново откройте карточку.';
        return;
      }
      saving = true;
      message.textContent = body.nomenclatureId ? 'Привязка номенклатуры…' : body.cardVersion ? 'Создание закупки…' : 'Проверка перехода…';
      try {
        if (file) body.attachment = await readStepFile(file);
        const response = await fetch(path, {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        if (!response.ok) throw Error((await response.json()).message || 'Не удалось изменить шаг.');
        const order = body.cardVersion ? await response.json() : null;
        if (body.nomenclatureId) boundPart = currentId;
        dirty = true;
        await load(currentId);
        message.textContent = body.serviceIds ? (body.serviceIds.length?'Услуги сохранены. После поступления или резерва детали задания появятся у механика.':'Деталь сохранена без услуги.') : path.endsWith('/receive') ? 'Приёмка проведена. Создано задание на размещение K2.' : body.taskId ? (body.action==='seen' ? 'Просмотр подтверждён. После перемещения подтвердите выполнение.' : 'Товар перемещён. Остатки и резервы обновлены.') : body.nomenclatureId ? 'Номенклатура привязана. Проверьте количество и завершите подбор.' : order ? 'Создан заказ поставщику '+order.number+'.' : body.processId ? 'Процесс назначен.' : card.intake
          ? 'Заявка зарегистрирована в Vitauto и передана на подбор номенклатуры (M2).' : 'Переход записан в журнал.';
      } catch (error) { message.textContent = error.message; }
      finally { saving = false; }
    };
    renderLineProcess(dialog.querySelector('.card-process'),card,send);
    title.textContent = card.number || 'Строка заказа';
    fields.replaceChildren();
    for (const cell of card.cells) {
      if (card.shipment && cell.id === 'shipment_date') {
        fields.append(shipmentForm(card.shipment));
        continue;
      }
      if (card.shipment && cell.id === 'shipment_number') continue;
      const row = document.createElement('div');
      row.className = 'card-line';
      const label = document.createElement(cell.field ? 'label' : 'span');
      label.textContent = cell.title;
      row.append(label);
      if (cell.id==='service_type' && card.services) {
        row.append(renderLineServices(card,send));
      } else if (cell.field) {
        const form = document.createElement('form');
        form.dataset.field = cell.field;
        form.dataset.title = cell.title;
        form.dataset.before = JSON.stringify(cell.value ?? null);
        form.dataset.status = card.statusTitle;
        const input = document.createElement('input');
        input.name = 'value';
        input.id = 'card-input-' + cell.field;
        label.htmlFor = input.id;
        input.type = cell.editor === 'checkbox' ? 'checkbox' : cell.editor === 'number' ? 'number' : 'text';
        if (input.type === 'number') input.step = 'any';
        input.checked = cell.value === true;
        input.value = cell.value ?? '';
        const button = document.createElement('button');
        button.dataset.warningKey = 'edit.' + cell.field;
        button.dataset.actionLabel = 'Сохранить';
        button.setAttribute('aria-label', 'Сохранить поле «' + cell.title + '»');
        button.setAttribute('data-icon', 'save');
        button.innerHTML = '<svg class="action-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8"/></svg>';
        form.append(input,button);
        // Кнопка видна только при изменении в связанном input: база — dataset.value
        // (заполняется при создании и после успешной отправки, не от текущего поля —
        // иначе «изменение» неотличимо от повторного открытия с тем же значением).
        // База хранится в том же виде, что и input.value: строка «как есть» (не JSON —
        // JSON.stringify добавлял бы кавычки, и сравнение всегда было бы «изменено»).
        button.dataset.value = input.type === 'checkbox' ? String(input.checked === true) : (cell.value ?? '');
        function reflectCard() {
          const changed = input.type === 'checkbox'
            ? input.checked !== (button.dataset.value === 'true')
            : input.value !== button.dataset.value;
          button.hidden = !changed;
        }
        reflectCard();
        input.addEventListener('input', reflectCard);
        input.addEventListener('change', reflectCard);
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
    dialog.querySelector('.card-process').hidden = true;
    dialog.querySelector('.card-comparison').hidden = true;
    partsToggle.hidden = true;
    partsToggle.setAttribute('aria-expanded', 'false');
    partsList.hidden = true;
    fields.replaceChildren();
    title.textContent = 'Карточка строки';
    message.textContent = 'Загрузка…';
    dialog.showModal();
    try {
      await load(currentId);
      message.textContent = '';
      if (open.dataset.shipment) fields.querySelector('[name="' + open.dataset.shipment + '"]')?.focus();
    }
    catch (error) {
      if (!dialog.open || currentId!==open.dataset.line) return;
      const retry=document.createElement('button');
      retry.type='button';
      retry.textContent='Повторить';
      retry.onclick=()=>open.click();
      message.replaceChildren(error.message+' ',retry);
    }
  });
  dialog.querySelector('[data-card-close]').onclick = () => { if (!saving) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    currentId = null;
    if (boundPart) refreshAfterCatalog(boundPart);
    else if (dirty) document.querySelector('#lines-filter')?.requestSubmit();
    boundPart = null;
  });
  fields.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    const form = event.target;
    if (fields.querySelector('.line-services[data-changed]')) {
      message.textContent='Сначала сохраните выбранные услуги.';
      return;
    }
    const input = form.elements.value;
    const value = input.type === 'checkbox' ? input.checked : input.value || null;
    // После успешного сохранения база сравнения кнопки обновляется новым значением,
    // иначе кнопка осталась бы видимой при том же значении (изменение ≠ повторное открытие).
    const btn = form.querySelector('button');
    if (btn) {
      btn.dataset.value = input.type === 'checkbox' ? String(value === true) : String(value ?? '');
      btn.hidden = true;
    }
    if (!await confirmLineEdit(btn || form.querySelector('button'), form.dataset.field, form.dataset.title,
      JSON.parse(form.dataset.before), value, form.dataset.status)) return;
    saving = true;
    message.textContent = 'Сохранение…';
    try {
      const response = await fetch('/lines/' + encodeURIComponent(currentId),{
        method:'PATCH', headers:{'Content-Type':'application/json','If-Match':String(version)},
        body:JSON.stringify({field:form.dataset.field,value,confirmed:true}),
      });
      if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить поле.');
      dirty = true;
      await reloadKeepingDrafts(form);
      message.textContent = 'Поле сохранено.';
    } catch (error) { message.textContent = error.message; }
    finally { saving = false; }
  });
  async function reloadKeepingDrafts(form) {
    const drafts = new Map();
    const shipment = fields.querySelector('.shipment-editor');
    for (const other of fields.querySelectorAll('form[data-field]')) {
      const el = other.elements.value;
      if (other !== form && el.dataset.changed) drafts.set(other.dataset.field,[el.value,el.checked]);
    }
    await load(currentId);
    if (shipment && shipment !== form) fields.querySelector('.shipment-editor')?.replaceWith(shipment);
    for (const other of fields.querySelectorAll('form[data-field]')) {
      const draft = drafts.get(other.dataset.field);
      if (!draft) continue;
      const el = other.elements.value;
      [el.value,el.checked] = draft;
      el.dataset.changed = 'true';
    }
  }
  fields.addEventListener('input', event => { event.target.dataset.changed = 'true'; });
})();
