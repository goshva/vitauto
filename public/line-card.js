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
  function currentFields(card) {
    const ids = new Set(['qty','comment']);
    const add = names => names.split(' ').forEach(name=>ids.add(name));
    const has = nodes => nodes.split(' ').some(n=>card.nodes.includes(n));
    if (has('N1 M1')) add('order_date order_internal_number order_client_number customer contract urgency_fact vehicle_plate_fact territory_fact name_fact article_fact qty_fact unit_fact');
    else add('name article unit');
    if (has('M2 A1 K8')) add('name_fact article_fact qty_fact unit_fact vehicle_plate_fact vin_fact brand_fact model_fact code_aa stock_qty ordered_in_transit_qty');
    if (has('M3 M8 M9 K2 K3 G3')) add('stock_qty reserve_qty stock_cell batch_fifo assembly_sent_date');
    if (has('M4 P1 M7 P2 M13')) add('supplier supplier_order_date delivery_term price sum code_aa');
    if (has('P1 M7 A3')) add('invoice_number invoice_date payment_form paid_status');
    if (has('K1 K2 M16 K6 P3')) add('supplier receipt_date upd_date upd_number stock_cell batch_fifo');
    if (has('M11 M12 K5 M15 K7 M19 N2a N3 N4')) add('customer shipment_date shipment_number');
    if (has('M15 K7')) add('doc_signed_original');
    if (card.nodes.some(n=>n.startsWith('G')) || has('M2 M3 M4 K1')) add('service_type');
    if (card.nodes.some(n=>n.startsWith('G'))) add('vehicle_plate_fact vin_fact qty_norm_hours_client');
    return ids;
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
      const showError = text => {
        if (card.id !== currentId) return;
        if (path !== '/lines/step') { message.textContent = text; return; }
        message.textContent = '';
        const panel = dialog.querySelector('.card-process');
        const alert = document.createElement('p');
        alert.setAttribute('role','alert');
        alert.className = 'step-error';
        alert.textContent = text;
        panel.append(alert);
        alert.scrollIntoView({block:'nearest'});
      };
      dialog.querySelector('.step-error')?.remove();
      if (fields.querySelector(body.serviceIds?'[data-changed]:not(.line-services)':'[data-changed]')) {
        showError('Сначала сохраните изменения полей или заново откройте карточку.');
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
      } catch (error) { showError(error.message); }
      finally { saving = false; }
    };
    renderLineProcess(dialog.querySelector('.card-process'),card,send);
    title.textContent = card.number || 'Строка заказа';
    const keepOpen = fields.querySelector('.card-more[open]') && fields.dataset.step===String(card.step);
    fields.dataset.step=String(card.step);
    fields.replaceChildren();
    const visible = currentFields(card);
    const heading=document.createElement('h3');
    heading.textContent=card.nodes.length?'Данные этапа · '+card.nodes.join(' + '):'Данные заявки';
    const more=document.createElement('details');
    more.className='card-more';
    more.open=!!keepOpen;
    const summary=document.createElement('summary');
    summary.textContent='Все остальные поля';
    more.append(summary);
    fields.append(heading);
    for (const cell of card.cells) {
      if (card.shipment && cell.id === 'shipment_date') {
        (visible.has(cell.id)?fields:more).append(shipmentForm(card.shipment));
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
        button.hidden = true;
        input.dataset.initial = input.type === 'checkbox' ? String(input.checked) : input.value;
        form.append(input,button);
        row.append(form);
      } else {
        const value = document.createElement('span');
        value.textContent = (cell.demo ? 'Демо · ' : '') + display(cell);
        row.append(value);
      }
      (visible.has(cell.id)?fields:more).append(row);
    }
    fields.append(more);
  }
  document.addEventListener('click', async event => {
    const open = event.target.closest('.open-line-card');
    if (!open) return;
    currentId = open.dataset.line;
    if (!dialog.open) dirty = false;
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
      if (open.dataset.shipment) fields.querySelector('.card-more').open=true;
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
    if (form.matches('form[data-field]') && !syncFieldSave(form.elements.value)) return;
    if (fields.querySelector('.line-services[data-changed]')) {
      message.textContent='Сначала сохраните выбранные услуги.';
      return;
    }
    const input = form.elements.value;
    const value = input.type === 'checkbox' ? input.checked : input.value || null;
    const btn = form.querySelector('button');
    if (!await confirmLineEdit(btn, form.dataset.field, form.dataset.title,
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
      input.dataset.initial = input.type === 'checkbox' ? String(value) : String(value ?? '');
      syncFieldSave(input);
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
      syncFieldSave(el);
    }
  }
  function syncFieldSave(input) {
    const initial = input.dataset.initial;
    const value = input.type === 'checkbox' ? String(input.checked) : input.value;
    const changed = input.type === 'number' && value !== '' && initial !== ''
      ? Number(value) !== Number(initial) : value !== initial;
    input.form.querySelector('button').hidden = !changed;
    if (changed) input.dataset.changed = 'true';
    else delete input.dataset.changed;
    return changed;
  }
  fields.addEventListener('input', event => {
    if (event.target.matches('form[data-field] input[name=value]')) syncFieldSave(event.target);
    else event.target.dataset.changed = 'true';
  });
})();
