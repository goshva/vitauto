// Карточка живёт вне заменяемой HTMX-панели. Новое открытие всегда читает текущую версию.
(() => {
  const dialog = document.querySelector('#line-card');
  let boundPart = null;
  if (!dialog) return;
  const message = dialog.querySelector('.card-message');
  const fields = dialog.querySelector('.card-fields');
  const title = dialog.querySelector('h2');
  const partsToggle = dialog.querySelector('.card-parts-toggle');
  const copyCard = dialog.querySelector('[data-copy-card]');
  const itemSummary = dialog.querySelector('.card-item');
  const partsDialog = dialog.querySelector('#card-parts');
  const partsList = partsDialog.querySelector('.parts-list');
  const partsEnd = partsList.querySelector('.parts-end');
  const partsTable = partsDialog.querySelector('table');
  const partsStatus = partsDialog.querySelector('[role=status]');
  const forms = new Intl.PluralRules('ru');
  function setCount(count) {
    const word = {one:'позиция',few:'позиции',many:'позиций'}[forms.select(count)] || 'позиций';
    partsToggle.textContent = (partsDialog.open?'Скрыть состав':'Состав заказа')+' · '+count+' '+word;
    partsToggle.setAttribute('aria-expanded',String(partsDialog.open));
    partsToggle.hidden = !count;
  }
  function quantity(item) {
    const raw = String(item.quantity ?? '').trim();
    if (!raw) return 'Количество не указано';
    const number = Number(raw.replace(',', '.'));
    return [Number.isFinite(number) ? number.toLocaleString('ru-RU') : raw,item.unit].filter(Boolean).join(' ');
  }
  let request;
  function hideParts() {
    request?.abort();
    partsDialog.open = false;
    partsToggle.setAttribute('aria-expanded','false');
  }
  function observeEnd(card, send, signal) {
    const task = card.transfer;
    let submitted = false;
    const check = async () => {
      if (submitted || signal.aborted || document.visibilityState !== 'visible' ||
          !dialog.open || !partsDialog.open || currentId !== card.id || version !== card.version) return;
      const end = partsEnd.getBoundingClientRect();
      // Прокрутка внутри состава и видимость за пределами закреплённой шапки.
      if (!end.height || document.elementFromPoint(end.left+end.width/2,end.top+end.height/2) !== partsEnd ||
          partsList.scrollHeight - partsList.scrollTop - partsList.clientHeight > 1) return;
      if (saving) return;
      submitted = true;
      observer.disconnect();
      partsStatus.textContent = 'Сохраняем просмотр…';
      await send('/ui/lines/'+card.id+'/transfer',{taskId:task.id,version:card.version,action:'seen',confirmed:true});
      if (!signal.aborted) partsStatus.textContent = 'Проверьте сообщение в карточке. Чтобы повторить, откройте состав заново.';
    };
    const observer = new IntersectionObserver(check,{threshold:[0,1]});
    signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
    document.addEventListener('visibilitychange',check,{signal});
    document.addEventListener('close',check,{capture:true,signal});
    dialog.addEventListener('scroll',check,{signal});
    partsList.addEventListener('scroll',check,{signal});
    observer.observe(partsEnd);
  }
  async function showParts(card, send, review) {
    const id = card.id;
    const {signal} = request = new AbortController();
    const body = partsTable.querySelector('tbody');
    body.replaceChildren();
    partsTable.hidden = true;
    partsStatus.textContent = 'Загрузка состава заказа…';
    partsDialog.open = true;
    setCount(card.itemCount);
    partsList.scrollTop = 0;
    try {
      const res = await fetch('/ui/lines/'+encodeURIComponent(id)+'/order-items',{signal,cache:'no-store'});
      if (!res.ok) throw Error();
      const items = await res.json();
      if (signal.aborted || currentId !== id || !partsDialog.open) return;
      if (items.length) setCount(items.length);
      for (const item of items) {
        const row = body.insertRow();
        row.insertCell().textContent = item.position;
        const name = row.insertCell();
        name.textContent = item.name || '—';
        if (item.id === id) {
          row.setAttribute('aria-current','true');
          const badge = document.createElement('small');
          badge.textContent = 'Текущая строка';
          name.append(badge);
        }
        row.insertCell().textContent = item.article || '—';
        row.insertCell().textContent = quantity(item);
      }
      partsTable.hidden = !items.length;
      partsStatus.textContent = items.length ? '' : 'В заказе нет товарных позиций.';
      if (items.length && review) {
        if (!items.some(item=>item.id===id)) {
          partsStatus.textContent = 'Строка не найдена в составе. Обновите карточку.';
          return;
        }
        partsStatus.textContent = 'Прокрутите состав до конца, чтобы отметить просмотр задания.';
        observeEnd(card,send,signal);
      }
    } catch {
      if (!signal.aborted) partsStatus.textContent = 'Не удалось загрузить состав заказа. Сверните и откройте его заново.';
    }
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
  function shipmentForm({linked,options,automatic,plannedDate,plannedNumber}) {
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
    const today=new Date();
    const draft = {date:plannedDate || (automatic ? new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10) : ''),number:plannedNumber || ''};
    if (automatic && !linked) {
      number.required=false;
      number.placeholder='Автоматически';
      button.removeAttribute('aria-label');
    }
    date.oninput = () => { draft.date=date.value; };
    number.oninput = () => { draft.number=number.value; };
    select.onchange = () => {
      const doc = selected();
      date.value = doc?.date ?? draft.date;
      number.value = doc?.number?.trim() || draft.number;
      date.readOnly = !!doc || !!plannedDate;
      number.readOnly = (!!doc && !linked) || !!plannedNumber;
      lineWarnings.label(button, linked ? 'shipment.number' : doc ? 'shipment.link' : 'shipment.create',
        linked ? 'Сохранить номер' : doc ? 'Привязать отгрузку' : automatic ? 'Сформировать ведомость' : 'Создать черновик');
      hint.textContent = linked ? 'Номер изменится у всех строк документа (' + linked.affected + ').'
        : doc ? 'Строка войдёт в выбранный черновик.' : 'Будет создан черновик для этой строки.';
    };
    select.onchange();
    form.onsubmit = async event => {
      event.preventDefault();
      event.stopPropagation();
      if (saving) return;
      if (fields.querySelector('form[data-field^="planned_shipment_"] [data-changed]')) {
        message.textContent='Сначала сохраните изменённые реквизиты строки.';
        return;
      }
      if (fields.querySelector('.line-services[data-changed]')) {
        message.textContent='Сначала сохраните выбранные услуги.';
        return;
      }
      const doc = selected();
      const data = {number:number.value.trim(),date:date.value,shipmentId:doc?.id,shipmentVersion:doc?.version,confirmed:true};
      if (!data.number && (!automatic || doc)) { number.focus(); return; }
      if (!await lineWarnings.ask(button, button.dataset.actionLabel + '?',
        linked ? 'Без номера' : 'Нет привязки', (data.number || 'Автоматический номер') + ' от ' + data.date.split('-').reverse().join('.'),
        hint.textContent, 'Статус и остатки не изменятся.',{field:'Отгрузочная ведомость'})) return;
      saving = true;
      button.disabled = true;
      try {
        const response = await fetch('/ui/lines/' + encodeURIComponent(currentId) + '/shipment',{
          method:'POST', headers:{'Content-Type':'application/json','If-Match':String(version)},body:JSON.stringify(data),
        });
        if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить отгрузку.');
        dirty = true;
        await reloadKeepingDrafts(form);
        message.textContent = automatic ? 'Ведомость сохранена. Проверьте её и передайте кладовщику.' : 'Отгрузка сохранена.';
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
    if (has('M2') && card.cells.some(c=>c.id==='markup_percent')) add('price sum rrc pricing_base markup_percent coefficient extra_field_1 extra_field_2 gross_profit');
    if (has('M3 M8 M9 K2 K3 G3')) add('stock_qty reserve_qty stock_cell batch_fifo assembly_sent_date');
    if (has('M4 P1 M7 P2 M13')) add('supplier supplier_order_date delivery_term price sum code_aa');
    if (has('P1 M7') && !card.supplierOrder?.preview) add('invoice_number invoice_date payment_form paid_status');
    if (has('K1 K2 M16 K6 P3')) add('supplier receipt_date upd_date upd_number stock_cell batch_fifo');
    if (has('M11 M12 K5 M15 K7 M19 N2a N3 N4')) add('customer shipment_date shipment_number');
    if (has('M15 K7')) add('doc_signed_original');
    if (card.nodes.some(n=>n.startsWith('G')) || has('M2 M3 M4 K1')) add('service_type');
    if (card.nodes.some(n=>n.startsWith('G'))) add('vehicle_plate_fact vin_fact qty_norm_hours_client');
    return ids;
  }
  let transferWatch;
  function watchTransfer(card) {
    const task=card.transfer;
    const status=dialog.querySelector('[data-transfer-status]');
    if (!task?.waitingForKeeper || !status) return;
    const {signal}=transferWatch=new AbortController();
    let timer, checking=false;
    const active=()=>!signal.aborted && dialog.open && currentId===card.id && document.visibilityState==='visible';
    const check=async()=>{
      if (!active() || checking) return;
      clearTimeout(timer);
      checking=true;
      try {
        if (saving) return;
        const response=await fetch('/ui/lines/'+encodeURIComponent(card.id)+'/transfer',{signal,cache:'no-store'});
        if (!response.ok) throw Error();
        const state=await response.json();
        if (!active() || saving) return;
        if (state.version===card.version && state.id===task.id && state.seen_at===task.seen_at && !state.done_at) {
          status.textContent='Карточка обновится автоматически.';
          return;
        }
        if (fields.querySelector('[data-changed]')) {
          status.textContent='Задание изменилось. Проверьте несохранённые правки в карточке.';
          return;
        }
        await load(card.id,false,signal);
      } catch {
        if (active()) status.textContent='Не удалось проверить перемещение. Повторим автоматически.';
      } finally {
        checking=false;
        if (active()) timer=setTimeout(check,5000);
      }
    };
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    document.addEventListener('visibilitychange',check,{signal});
    timer=setTimeout(check,5000);
  }
  async function load(id, keepParts=false, watchSignal) {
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
    if (watchSignal && (watchSignal.aborted || saving || fields.querySelector('[data-changed]'))) return;
    transferWatch?.abort();
    if (watchSignal) dirty=true;
    version = card.version;
    copyCard.hidden = false;
    const expanded = partsDialog.open;
    const preserve = keepParts && expanded && card.transfer?.seen_at && !partsTable.hidden;
    if (preserve) {
      request?.abort();
      partsStatus.textContent = 'Состав просмотрен. Выполнение перемещения подтвердите отдельно.';
    } else hideParts();
    setCount(card.itemCount);
    itemSummary.textContent = [card.item.name,card.item.article,quantity(card.item)].filter(Boolean).join(' · ');
    partsDialog.querySelector('h3').textContent = 'Состав заказа'+(card.number ? ' · '+card.number : '');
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
      message.textContent = body.action==='seen' ? 'Сохраняем просмотр…' : body.nomenclatureId ? 'Привязка номенклатуры…' : body.cardVersion ? 'Создание закупки…' : 'Проверка перехода…';
      try {
        if (file) body.attachment = await readStepFile(file);
        const headers={'Content-Type':'application/json'};
        if (card.dispatch?.issue && path.endsWith('/ship')) headers['If-Match']=card.id+'/'+card.version;
        const billing=path.endsWith('/billing');
        if (billing) {
          delete headers['Content-Type'];
          headers['If-Match']=String(card.supplierOrder.version);
        }
        const response = await fetch(path, {method:'POST',headers,body:billing?new URLSearchParams(body):JSON.stringify(body)});
        if (!response.ok) throw Error((await response.json()).message || 'Не удалось изменить шаг.');
        const order = body.cardVersion ? await response.json() : null;
        const allocation=path==='/supply/available'?await response.json():null;
        const mixed = body.mixedBuy ? (await response.json()).mixedOrder : null;
        if (body.nomenclatureId) boundPart = currentId;
        dirty = true;
        await load(currentId,body.action==='seen');
        if (path === '/returns' || path.startsWith('/returns/')) {
          message.textContent = 'Возврат обновлён. Изменение записано в журнал.';
          return;
        }
        if(allocation){
          message.textContent='Зарезервировано '+allocation.reservedQty+(allocation.backordered?' · Создана строка дозаказа.':' · Изменение записано в журнал.');
          return;
        }
        if(path==='/order-actions/release'){message.textContent='Резерв снят. Изменение записано в журнал.';return;}
        if(path==='/order-actions/reselect'){message.textContent='Строка возвращена на подбор. Сверьте артикул клиента.';return;}
        if (mixed) {
          message.textContent='Создан заказ поставщику '+mixed.number+' · '+mixed.buy+' '+(card.item.unit||'')+'. ';
          if (mixed.lineId!==card.id) {
            const link=document.createElement('a');
            link.href='/line?card='+encodeURIComponent(mixed.lineId);
            link.textContent='Открыть закупочную часть → M4';
            message.append(link);
          }
          return;
        }
        if (billing) {
          message.textContent=body.action==='next'?'Контроль оплаты завершён. Строки заказа перешли на следующий этап.':
            'Строки заказа переданы на контроль оплаты (M7).';
          return;
        }
        if (path.endsWith('/ship')) { message.textContent='Отгрузка подтверждена. Товар списан, резерв снят.'; return; }
        if (body.customerReceipt) { message.textContent='Получение клиентом отмечено. Строка передана на контроль документов.'; return; }
        if (card.dispatch?.prepare && path==='/lines/step') { message.textContent='Ведомость передана кладовщику. Товар не списан.'; return; }
        message.textContent = body.decision ? ({submit:'Передано администратору.',return:'Возвращено менеджеру.',approve:'Закупка проведена. Статус — «Оплачен».'})[body.decision] : body.serviceIds ? (body.serviceIds.length?'Услуги сохранены. После поступления или резерва детали задания появятся у механика.':'Деталь сохранена без услуги.') : path.endsWith('/receive') ? 'Приёмка проведена. Создано задание на размещение K2.' : body.taskId ? (body.action==='seen' ? 'Просмотр подтверждён. После перемещения подтвердите выполнение.' : 'Товар перемещён. Остатки и резервы обновлены.') : body.nomenclatureId ? 'Номенклатура привязана. Проверьте количество и завершите подбор.' : order ? 'Создан заказ поставщику '+order.number+'.' : body.processId ? 'Процесс назначен.' : card.intake
          ? 'Заявка зарегистрирована в Vitauto и передана на подбор номенклатуры (M2).' : 'Переход записан в журнал.';
      } catch (error) { showError(error.message); }
      finally { saving = false; }
    };
    const returnsBox = dialog.querySelector('.card-returns');
    returnsBox.hidden = !card.returnsHtml;
    returnsBox.innerHTML = card.returnsHtml ? '<strong>Возвраты</strong>' + card.returnsHtml : '';
    const intake=returnsBox.querySelector('[data-intake]');
    if (intake) {
      const area=returnsBox.querySelector('[data-intake-fields]');
      intake.onclick=()=>{area.hidden=!area.hidden;intake.setAttribute('aria-expanded',String(!area.hidden));};
      const physical=area.querySelector('[data-physical]');
      physical.onchange=()=>{area.querySelector('button[type=submit]').disabled=!physical.checked;};
    }
    returnsBox.onsubmit = event => {
      event.preventDefault();
      const form = event.target;
      if (saving || form.querySelector('button').disabled || !confirm(form.querySelector('button').textContent + '?')) return;
      const data={...JSON.parse(form.dataset.body), ...Object.fromEntries(new FormData(form))};
      if(data.kind==='client')data.warehouseConfirmed=data.warehouseConfirmed==='true';
      send(form.dataset.post,data);
    };
    const review = card.transfer?.canAct && !card.transfer.seen_at && !card.transfer.done_at;
    partsToggle.onclick = () => {
      if (!partsDialog.open) return showParts(card,send,review);
      hideParts();
      setCount(card.itemCount);
    };
    if (!preserve && card.itemCount && (review || expanded)) showParts(card,send,review);
    const reserveBox=dialog.querySelector('.card-reserve');
    reserveBox.replaceChildren();
    const refreshStock=async()=>{
      if (saving || currentId!==card.id) return;
      if (fields.querySelector('[data-changed]')) {
        message.textContent='Сначала сохраните изменения полей.';
        return;
      }
      message.textContent='Проверяем остаток…';
      try { await load(card.id); message.textContent=''; }
      catch (error) { message.textContent=error.message; }
    };
    renderReservation(reserveBox,card,send,refreshStock);
    renderLineProcess(dialog.querySelector('.card-process'),card,send,refreshStock);
    title.textContent = 'Строка №'+card.position+(card.number ? ' · Заказ '+card.number : '');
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
      if (card.virtualBuy?.suppliers && ['supplier','price','sum'].includes(cell.id)) continue;
      if (card.virtualBuy && card.step===5 && ['invoice_number','invoice_date','payment_form','paid_status'].includes(cell.id)) continue;
      const planned = cell.field?.startsWith('planned_shipment_');
      if (planned && card.shipment && cell.id === 'shipment_number') {
        const create = document.createElement('details');
        const caption = document.createElement('summary');
        caption.textContent = 'Сформировать или привязать ведомость';
        create.append(caption, shipmentForm(card.shipment));
        (visible.has(cell.id)?fields:more).append(create);
      }
      if (!planned && card.shipment && cell.id === 'shipment_date') {
        (visible.has(cell.id)?fields:more).append(shipmentForm(card.shipment));
        continue;
      }
      if (!planned && card.shipment && cell.id === 'shipment_number') continue;
      const row = document.createElement('div');
      row.className = 'card-line';
      row.dataset.columnId = cell.id;
      if (cell.id==='price' && visible.has('markup_percent')) {
        const pricing = document.createElement('h3');
        pricing.textContent = 'Цена и валовая прибыль';
        fields.append(pricing);
      }
      const label = document.createElement(cell.field ? 'label' : 'span');
      label.textContent = cell.title;
      row.append(label);
      if (cell.id==='service_type' && card.services) {
        row.append(renderLineServices(card,send));
      } else if (cell.field && cell.id!=='car_select') {
        const form = document.createElement('form');
        form.dataset.field = cell.field;
        form.dataset.title = cell.title;
        form.dataset.before = JSON.stringify(cell.value ?? null);
        form.dataset.status = card.statusTitle;
        const input = document.createElement('input');
        input.name = 'value';
        input.id = 'card-input-' + cell.field;
        label.htmlFor = input.id;
        input.type = cell.editor === 'date' ? 'date' : cell.editor === 'checkbox' ? 'checkbox' : cell.editor === 'number' ? 'number' : 'text';
        if (cell.field === 'planned_shipment_number') input.maxLength = 100;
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
      } else if (cell.id==='car_select') {
        const sel = document.createElement('div');
        sel.className = 'card-car-select';
        const wrap = document.createElement('div');
        wrap.className = 'car-picker';
        const input = document.createElement('input');
        input.type = 'text';
        input.id = 'card-input-car_select';
        input.placeholder = 'Поиск авто (от 3 букв)';
        input.autocomplete = 'off';
        input.setAttribute('aria-label', 'Поиск автомобиля по марке, модели, госномеру или VIN');
        const list = document.createElement('ul');
        list.className = 'car-suggest';
        list.setAttribute('role', 'listbox');
        input.after(list);
        const select = document.createElement('select');
        select.name = 'carId';
        select.id = 'card-input-car_select';
        label.htmlFor = input.id;
        select.append(new Option('Не выбран', ''));
        for (const car of card.cars ?? []) {
          const labelCar = [car.code, car.name, car.plate, car.vin].filter(Boolean).join(' · ');
          select.add(new Option(labelCar, car.id));
        }
        select.value = card.carId ?? '';
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'add-car';
        addBtn.textContent = '+ Добавить автомобиль';
        addBtn.setAttribute('aria-label', 'Добавить автомобиль в справочник автопарка');
        addBtn.onclick = () => { window.open('/directories?kind=fleet', '_blank'); };
        sel.append(wrap, select, addBtn);
        row.append(sel);
        const form = document.createElement('form');
        form.dataset.field = 'car_select';
        form.dataset.title = cell.title;
        form.dataset.before = JSON.stringify(card.carId ?? null);
        form.dataset.status = card.statusTitle;
        form.style.display = 'none';
        form.append(select);
        const button = document.createElement('button');
        button.type = 'submit';
        button.hidden = true;
        form.append(button);
        row.append(form);
        let suggestAbort = null;
        input.oninput = () => {
          list.replaceChildren();
          input.dataset.changed = 'true';
          suggestAbort?.abort();
          const q = input.value.trim().toLowerCase();
          if (q.length < 3) return;
          suggestAbort = new AbortController();
          (async () => {
            try {
              const res = await fetch('/ui/lines/' + encodeURIComponent(currentId) + '/car-suggest?q=' + encodeURIComponent(q), {signal: suggestAbort.signal, cache:'no-store'});
              if (!res.ok || suggestAbort.signal.aborted) return;
              const cars = await res.json();
              if (suggestAbort.signal.aborted) return;
              for (const car of cars) {
                const opt = document.createElement('li');
                opt.setAttribute('role', 'option');
                opt.textContent = [car.code, car.name, car.plate, car.vin].filter(Boolean).join(' · ');
                opt.dataset.carId = car.id;
                opt.onclick = () => { select.value = car.id; input.value = ''; list.replaceChildren(); input.dataset.changed = 'true'; };
                list.append(opt);
              }
              if (!cars.length) { const empty = document.createElement('li'); empty.textContent = 'Нет совпадений'; empty.className = 'car-suggest-empty'; list.append(empty); }
            } catch { /* запрос прерван — молчим */ }
          })();
        };
        input.onkeydown = (e) => {
          if (e.key === 'Escape') { input.value = ''; list.replaceChildren(); }
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const opts = list.querySelectorAll('li[role=option]');
            if (!opts.length) return;
            e.preventDefault();
            const focus = Array.from(opts).findIndex(o => o === document.activeElement);
            const next = e.key === 'ArrowDown' ? (focus < 0 ? 0 : Math.min(focus+1, opts.length-1)) : (focus < 0 ? opts.length-1 : Math.max(focus-1, 0));
            opts[next]?.focus();
          } else if (e.key === 'Enter') {
            const focus = list.querySelector('li[role=option]:focus');
            if (focus) { select.value = focus.dataset.carId; input.value = ''; list.replaceChildren(); input.dataset.changed = 'true'; }
          }
        };
        list.addEventListener('mouseleave', () => document.activeElement?.blur());
      } else {
        const value = document.createElement('span');
        value.textContent = (cell.demo ? 'Демо · ' : '') + display(cell);
        row.append(value);
      }
      (visible.has(cell.id)?fields:more).append(row);
    }
    fields.append(more);
    watchTransfer(card);
  }
  function cardAddress(id) {
    const url=new URL(location.href);
    if (id) url.searchParams.set('card',id);
    else url.searchParams.delete('card');
    history.replaceState(history.state,'',url);
  }
  copyCard.onclick=async()=>{
    const id=currentId;
    const link=new URL('/line',location.origin);
    link.searchParams.set('card',id);
    try {
      await navigator.clipboard.writeText(link.href);
      if (currentId===id) copyCard.textContent='Ссылка скопирована';
    } catch {
      if (currentId===id) window.prompt('Скопируйте ссылку на карточку',link.href);
    }
  };
  async function openCard(id,shipment) {
    transferWatch?.abort();
    hideParts();
    currentId = id;
    cardAddress(id);
    copyCard.hidden=true;
    copyCard.textContent='Скопировать ссылку';
    if (!dialog.open) dirty = false;
    dialog.querySelector('.card-process').hidden = true;
    dialog.querySelector('.card-comparison').hidden = true;
    dialog.querySelector('.card-returns').hidden = true;
    dialog.querySelector('.card-reserve').replaceChildren();
    partsToggle.hidden = true;
    itemSummary.textContent = '';
    fields.replaceChildren();
    title.textContent = 'Карточка строки';
    message.textContent = 'Загрузка…';
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    try {
      await load(id);
      if (!dialog.open || currentId!==id) return;
      message.textContent = '';
      if (shipment) fields.querySelector('.card-more').open=true;
      if (shipment) fields.querySelector('[name="' + shipment + '"]')?.focus();
    }
    catch (error) {
      if (!dialog.open || currentId!==id) return;
      const retry=document.createElement('button');
      retry.type='button';
      retry.textContent='Повторить';
      retry.onclick=()=>openCard(id,shipment);
      message.replaceChildren(error.message+' ',retry);
    }
  }
  document.addEventListener('click', event => {
    const open=event.target.closest('.open-line-card, .line-quick');
    if (!open) return;
    if (open.matches('a') && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    openCard(open.dataset.line,open.dataset.shipment);
  });
  dialog.querySelector('[data-card-close]').onclick = () => { if (!saving) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    transferWatch?.abort();
    hideParts();
    cardAddress(null);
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
    const pricingFields = ['markup_percent','coefficient','sale_price','rrc','cost_price','quantity'];
    if (pricingFields.includes(form.dataset.field) && pricingFields.some(key =>
        key!==form.dataset.field && fields.querySelector('form[data-field="'+key+'"] [data-changed]'))) {
      message.textContent='Изменяйте по одному полю расчёта. Верните остальные поля к сохранённым значениям.';
      return;
    }
    const value = input.type === 'checkbox' ? input.checked : input.value || null;
    const btn = form.querySelector('button');
    if (form.dataset.field === 'car_select') {
      const select = form.querySelector('select[name=carId]');
      const carId = select.value || null;
      if (saving) return;
      saving = true;
      message.textContent = 'Сохранение автомобиля…';
      try {
        const response = await fetch('/ui/lines/' + encodeURIComponent(currentId) + '/car',{
          method:'POST', headers:{'Content-Type':'application/json','If-Match':String(version)},
          body:JSON.stringify({carId, version, confirmed:true}),
        });
        if (!response.ok) throw Error((await response.json()).message || 'Не удалось выбрать автомобиль.');
        dirty = true;
        await reloadKeepingDrafts(form);
        message.textContent = carId ? 'Автомобиль привязан.' : 'Автомобиль снят.';
      } catch (error) { message.textContent = error.message; }
      finally { saving = false; }
      return;
    }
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
    if (shipment && shipment !== form && !form.dataset.field?.startsWith('planned_shipment_')) fields.querySelector('.shipment-editor')?.replaceWith(shipment);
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
  const initial=new URLSearchParams(location.search).get('card');
  if (initial && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(initial)) openCard(initial);
})();
