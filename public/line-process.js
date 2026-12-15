function renderTransfer(panel,card,send) {
  const t=card.transfer;
  const box=document.createElement('section');
  box.className='zone-task';
  box.dataset.testid='zone-task';
  const add=(tag,text)=>{
    const el=document.createElement(tag);
    el.textContent=text;
    box.append(el);
    return el;
  };
  const time=value=>new Date(value).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
  add('strong','Перемещение · '+(t.done_at?'Выполнено':t.seen_at?'Просмотрено':'Новое задание кладовщику'));
  add('div',t.warehouse+' · '+t.source+' → '+t.destination);
  add('div',[t.name,t.article,t.batch].filter(Boolean).join(' · ')+' · Переместить '+Number(t.quantity));
  if (!t.done_at) {
    add('div','В исходной ячейке '+Number(t.balance)+' · В резерве '+Number(t.reserved)+' · Резерв строки '+Number(t.held));
    if (Number(t.balance)<Number(t.quantity)) add('strong','Недостаточный остаток. Сверьте исходную ячейку.');
  }
  if (t.seen_at) add('small','Просмотрено '+time(t.seen_at)+(t.done_at?' · Выполнено '+time(t.done_at):''));
  if (!t.done_at && t.canAct) {
    const action=t.seen_at?'done':'seen';
    const button=add('button',t.seen_at?'Подтвердить выполнение':'Подтвердить просмотр');
    button.type='button';
    button.className='primary';
    button.dataset.testid='transfer-'+action;
    if (t.seen_at) {
      const label=document.createElement('label');
      const check=document.createElement('input');
      check.type='checkbox';
      check.onchange=()=>{button.disabled=!check.checked;};
      label.append(check,' Товар перемещён, ячейка и количество проверены');
      button.before(label);
      button.disabled=true;
    }
    button.onclick=async()=>{
      button.disabled=true;
      try { await send('/ui/lines/'+card.id+'/transfer',{taskId:t.id,version:card.version,action,confirmed:true}); }
      finally {button.disabled=false;}
    };
  } else if (!t.done_at) add('div',t.seen_at?'Задание принято кладовщиком. Ожидается выполнение.':'Ожидается подтверждение кладовщика.');
  panel.append(box);
}

function readStepFile(file) {
  if (!file.size || file.size > 5 * 1024 * 1024) throw Error('Выберите непустой файл до 5 МБ.');
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('Не удалось прочитать файл.'));
    reader.onload = () => resolve({filename:file.name,content:reader.result.split(',')[1]});
    reader.readAsDataURL(file);
  });
}

function renderReceipt(panel,card,send) {
  const item=card.receiving;
  drawTimeline(panel,card.timeline,card.step);
  const form=document.createElement('form');
  form.className='zone-task';
  panel.append(form);
  if (!item.canAct) {
    form.textContent='Приёмку по УПД подтверждает кладовщик в карточке строки.';
    return;
  }
  form.innerHTML=`
    <strong>Приёмка по УПД</strong><span></span>
    <label>Номер УПД <input name="number" maxlength="100" required></label>
    <label>Дата УПД <input name="date" type="date" required></label>
    <label>Принято фактически <input name="quantity" type="number" min="0.01" step="0.01" required></label>
    <label>УПД · PDF или фото до 5 МБ (необязательно)
      <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp"></label>
    <label><input type="checkbox" required> Товар и количество сверены с УПД</label>
    <small>Товар поступит в зону приёмки. На K2 появится задание на размещение.</small>
    <button class="primary">Провести приёмку → K2</button>`;
  form.querySelector('span').textContent=[item.name,item.article,'Ожидается '+Number(item.quantity)].filter(Boolean).join(' · ');
  form.onsubmit=async event=>{
    event.preventDefault();
    event.stopPropagation();
    const data=new FormData(form);
    const button=form.querySelector('button');
    button.disabled=true;
    try {
      await send('/ui/lines/'+card.id+'/receive',{version:card.version,confirmed:true,
        number:data.get('number'),date:data.get('date'),quantity:data.get('quantity')},form.querySelector('[name=file]').files[0]);
    } finally {button.disabled=false;}
  };
}

function renderLineProcess(panel, card, send) {
  const r = card.route;
  panel.replaceChildren();
  panel.hidden = false;
  panel.dataset.level = 'idle';
  for (const link of card.links || []) {
    const closed = link.field==='process_clone';
    const note = document.createElement('p');
    note.textContent = (closed ? 'Процесс завершён. ' : 'Новая строка с шага '+link.details.toStep+'. ')+
      'Причина — '+link.comment+'. Новые данные — '+link.details.instructions+' ';
    const jump = document.createElement('button');
    jump.type='button';
    jump.className='open-line-card';
    jump.dataset.line=closed ? link.details.clone : link.details.source;
    jump.textContent=closed ? 'Открыть новую строку' : 'Открыть оригинал';
    note.append(jump);
    panel.append(note);
    if (closed) return;
  }
  if (card.work?.tasks) {
    const tasks=document.createElement('p');
    tasks.textContent='Мои работы · '+card.work.tasks;
    panel.append(tasks);
  }
  if (card.work?.available) {
    const plan=document.createElement('a');
    plan.href='/mechanic-services?line='+encodeURIComponent(card.id);
    plan.textContent='Запланировать работу по детали';
    panel.append(plan);
  }
  if (card.receipt) {
    const doc=document.createElement(card.receipt.file?'a':'strong');
    doc.textContent='УПД № '+card.receipt.number+' от '+card.receipt.date+(card.receipt.file?' · Скачать':' · Проведён');
    if (card.receipt.file) doc.href='/lines/step/evidence/'+card.receipt.file;
    panel.append(doc);
  }
  if (card.transfer) {
    renderTransfer(panel,card,send);
    if (!card.transfer.done_at) {
      if (card.timeline) drawTimeline(panel,card.timeline,card.step);
      return;
    }
  }
  if (card.receiving) return renderReceipt(panel,card,send);
  if (card.task) {
    const link = document.createElement('a');
    link.href = '/documents/picking/'+card.task;
    link.target = '_blank';
    link.textContent = 'Открыть задание на комплектацию';
    panel.append(link);
  }
  const orderUrl = card.supplierOrder && '/documents/supplier-orders/'+card.supplierOrder.id;
  if (orderUrl) {
    const link = document.createElement('a');
    link.href = orderUrl+(card.billing?'#billing':'');
    link.textContent = (card.billing ? 'Счета и оплата · ' : 'Заказ поставщику · ')+(card.supplierOrder.number || 'Открыть');
    panel.append(link);
  }
  if (!r || card.intake || (card.billing && card.supplierOrder)) {
    if (card.timeline) drawTimeline(panel,card.timeline,card.step);
    else panel.textContent = card.statusTitle + ' · Процесс не назначен';
    if (card.billing && card.supplierOrder) {
      const note = document.createElement('p');
      note.textContent = card.billing==='P1' ? 'В заказе поставщику подтвердите заказ, добавьте счёт и передайте его на оплату.'
        : 'Откройте заказ поставщику, чтобы проверить оплату и перейти на следующий шаг.';
      panel.append(note);
      if (card.billing==='P1') {
        const order = document.createElement('a');
        order.href = orderUrl;
        order.textContent = 'Открыть заказ поставщику' + (card.supplierOrder.number ? ' · '+card.supplierOrder.number : '');
        panel.append(order);
      }
    }
    if (card.catalog) renderLineCatalog(panel,card,send);
    if (card.intake) {
      const button = document.createElement('button');
      const ready = document.createElement('strong');
      ready.textContent='✓ Заказ клиента найден. Заявку можно принять.';
      panel.dataset.level='safe';
      panel.append(ready,document.createElement('br'));
      const action = card.step === 1 ? 'Принять заявку' : 'Завершить регистрацию';
      lineWarnings.label(button,'register.'+card.process+'.'+card.step,action+' → M2');
      button.onclick = async () => {
        if (!await lineWarnings.ask(button,action+'?', card.step === 1 ? 'N1 · Заявка клиента' : 'M1 · Регистрация в Vitauto','M2 · Подбор номенклатуры · Менеджер',
          'Vitauto автоматически зарегистрирует заявку по заказу клиента и передаст её на подбор. Статус останется «Новый». Закупка не создаётся.',card.number || 'Заказ клиента')) return;
        await send('/lines/step',{dir:'next',confirmed:true,
          line:{id:card.id,version:card.version,process:card.process,step:card.step}});
      };
      panel.append(button);
    }
    return;
  }
  const add = (tag,text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    panel.append(el);
    return el;
  };
  const label = s => s.nodes.join(' + ') + ' · ' + s.title + ' · ' + s.roles;
  const context = (card.number || 'Строка заказа') + ' · ' + card.statusTitle + '.';
  panel.dataset.level = r.level;
  if (!r.current) {
    panel.dataset.level = 'idle';
    add('strong',card.statusTitle + ' · ' + (card.process ? 'Проверьте маршрут' : 'Процесс не назначен'));
    if (!r.choices.length) {
      add('p',r.blocks.join(' ') || 'Нет маршрута, начинающегося с этого статуса. Сверьте связанные документы.');
      return;
    }
    const select = add('select','');
    select.setAttribute('aria-label','Выберите процесс');
    select.add(new Option('Выберите процесс…',''));
    r.choices.forEach(x => select.add(new Option(x.title,x.id)));
    const preview = add('div','');
    preview.setAttribute('aria-live','polite');
    const effect = 'Назначение закрепит маршрут. Сменить его или вернуться назад из карточки нельзя. Статус и документы сохранятся.';
    add('small',effect);
    const button = add('button','Назначить процесс');
    button.disabled = true;
    select.onchange = () => {
      const choice = r.choices.find(x => x.id === select.value);
      button.disabled = !choice;
      preview.replaceChildren();
      if (choice) drawTimeline(preview,choice.timeline,null);
      if (choice) lineWarnings.label(button,'assign.'+choice.id,'Назначить процесс');
    };
    button.onclick = async () => {
      if (await lineWarnings.ask(button,'Назначить процесс?', 'Без процесса',select.selectedOptions[0].text+' · '+label(r.choices.find(x=>x.id===select.value).first),effect,context))
        await send('/lines/'+card.id+'/process',{processId:select.value,version:card.version,confirmed:true});
    };
    return;
  }
  drawTimeline(panel,card.timeline,card.step);
  add('small',r.current.note + ' Статус строки — «'+card.statusTitle+'».');
  if (!r.next) {
    add('p','Последний узел маршрута. Следующего шага нет.');
    return;
  }

  if (card.catalog) renderLineCatalog(panel,card,send);
  if (card.serviceReserve) {
    add('strong','Резерв для услуги не требуется');
    for (const text of r.blocks) add('p',text);
    if (card.serviceReserve.work) {
      add('a','Открыть заказ-наряд').href='/documents/work-orders/'+card.serviceReserve.work;
      for (const part of card.parts.filter(part=>part.workPartId)) {
        const open=add('button','Открыть деталь · '+[part.name,part.article,part.quantity,part.unit].filter(Boolean).join(' '));
        open.type='button';
        open.className='open-line-card';
        open.dataset.line=part.workPartId;
      }
    }
    return;
  }
  if (card.purchase) {
    const p = card.purchase;
    const virtual = r.current.nodes.includes('M13');
    if (p.error) { add('p',p.error); return; }
    if (p.suppliers) {
      const part = [p.name,p.article,'Количество '+Number(p.quantity)].filter(Boolean).join(' · ');
      add('p',part);
      if (!p.suppliers.length) { add('p','Нет действующих поставщиков.'); return; }
      const start = virtual ? add('a','Новая закупка') : add('strong','Новая закупка');
      const label = add('label','Поставщик');
      const select = document.createElement('select');
      select.name = 'supplierId';
      label.append(select);
      select.add(new Option('Выберите поставщика',''));
      for (const supplier of p.suppliers) select.add(new Option(supplier.name,supplier.id));
      select.value = p.selected || '';
      const button = add('button','Создать закупку');
      if (virtual) {
        const form = add('div','');
        form.id = 'purchase-'+card.id;
        form.hidden = true;
        form.append(label,button);
        start.href = '#'+form.id;
        start.setAttribute('aria-controls',form.id);
        start.setAttribute('aria-expanded','false');
        start.onclick = event => {
          event.preventDefault();
          form.hidden = false;
          start.setAttribute('aria-expanded','true');
          select.focus();
        };
        add('small','Выберите поставщика и нажмите «Создать закупку». Чек подтверждает администратор на A3.');
      }
      lineWarnings.label(button,'purchase.create','Создать закупку');
      const refresh = () => { button.disabled = !select.value; };
      select.onchange = refresh;
      refresh();
      button.onclick = async () => {
        const supplierId = select.value;
        if (!supplierId || !await lineWarnings.ask(button,'Создать закупку?',part,select.selectedOptions[0].text,
          'Будет создан заказ поставщику только для этой строки. '+
          (virtual ? 'Чек подтверждает администратор на A3.' : 'Переход на P1 выполняется отдельно.'),context)) return;
        button.disabled = true;
        try { await send('/supplier-orders',{lineId:card.id,supplierId,cardVersion:card.version,confirmed:true}); }
        finally { refresh(); }
      };
      return;
    }
    if (!p.number || p.state === 'cancelled') {
      add('p','Связанный заказ отменён или недоступен. Проверьте документ закупки.');
      return;
    }
    if (!card.supplierOrder) add('strong','Заказ поставщику · '+p.number);
    if (card.requiresAdmin) {
      add('p','Заказ поставщику создан. Обратитесь к администратору для подтверждения чека на A3.');
      return;
    }
  }
  const level = {blocked:'Требуется связанная операция',warning:'Требуется подтверждение',safe:'Без изменения статуса и остатков'};
  add('strong',level[r.level]);
  for (const text of [...r.blocks,...r.warnings]) add('p',text);
  for (const doc of r.docs) add('small',doc.title + (doc.linked ? ' · документ найден' : ' · требуется подтверждение'));
  if (r.blocks.length && card.process==='happy' && (r.current.nodes.includes('M12') || r.current.nodes.includes('N2a'))) {
    if (r.current.nodes.includes('M12') && !r.docs.some(d=>d.linked))
      add('p','Администратор заполняет дату и номер отгрузки ниже в карточке и нажимает «Создать черновик».');
    else {
      const link=add('a','Открыть отгрузки');
      link.href='/documents/shipments';
    }
  }
  if (r.blocks.length) return;
  const photo = r.current.nodes.includes('K3');
  const upload = photo || r.docs.some(d=>!d.linked) ? add('input','') : null;
  if (upload) {
    upload.type = 'file';
    if (photo) upload.accept = 'image/jpeg,image/png,image/webp';
    upload.setAttribute('aria-label',photo ? 'Фото комплектации (необязательно)' : 'Подтверждающий документ до 5 МБ');
    add('small',photo ? 'Фото необязательно · JPEG, PNG или WebP до 5 МБ' : 'Приложите документ до 5 МБ.');
  }
  const action = photo ? 'Подтвердить комплектацию' : r.current.nodes.includes('M9') ? 'Сформировать задание → K3'
    : r.current.nodes.includes('M2') && r.next.nodes.includes('M4') ? 'Завершить подбор → M4'
    : card.purchase ? 'Перейти на '+r.next.nodes.join(' + ') : r.reserve ? 'Зарезервировать и перейти на M3' : 'Перейти на следующий шаг';
  const button = add('button',action);
  if (upload && !photo) {
    button.disabled = true;
    upload.onchange = () => { button.disabled = !upload.files.length; };
  }
  if (r.warnings.length) lineWarnings.label(button,'step.'+card.process+'.'+card.step+(r.reserve?'.reserve':''),action);
  button.onclick = async () => {
    if (r.warnings.length && !await lineWarnings.ask(button,action+'?',label(r.current),label(r.next),r.warnings.join(' '),context)) return;
    await send('/lines/step',{dir:'next',confirmed:true,reserve:r.reserve,
      line:{id:card.id,version:card.version,process:card.process,step:card.step}},upload?.files[0]);
  };
}

document.addEventListener('htmx:afterSwap', () => {
  for (const button of document.querySelectorAll('[data-step-warning]'))
    lineWarnings.label(button,button.dataset.warningKey,button.dataset.actionLabel);
});

// Групповое действие остаётся привязано к выбору оператора.
document.addEventListener('htmx:confirm',async event => {
  const button = event.detail.elt;
  if (!button?.dataset.stepWarning) return;
  event.preventDefault();
  lineWarnings.label(button,'batch.'+button.dataset.stepWarning,button.dataset.actionLabel);
  const params = JSON.parse(button.getAttribute('hx-vals'));
  if (!await lineWarnings.ask(button,button.dataset.prompt || 'Перевести выбранные строки?',button.dataset.from,button.dataset.to,
    'Шаг и статус будут сверены с документами. Если одна строка не пройдёт проверку, вся группа останется на месте.',
    'Выбрано строк — '+params.ids.split(',').length+'.'+
    (Number(params.orderScope?.split('/')[2])>params.ids.split(',').length?' Они перейдут в отдельный подзаказ.':''))) return;
  if (!button.isConnected) return;
  button.setAttribute('hx-vals',JSON.stringify({...params,confirmed:true}));
  event.detail.issueRequest(true);
});

function drawTimeline(host, timeline, current) {
  const {title,steps} = timeline;
  const stepTitle = step => [...new Set(step.title.split(' / '))].join(' / ');
  const total = steps.length;
  const at = steps.some(s => s.n === current) ? current : null;
  const node = (parent,tag,text='',cls='') => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const box = node(host,'div','','route-map');
  const head = node(box,'div','','route-heading');
  node(head,'strong',title);
  node(head,'span',at ? 'Шаг '+at+' из '+total : 'Предпросмотр · шагов '+total);
  const list = node(box,'ol','','route-track');
  list.setAttribute('aria-label','Этапы процесса');
  let last = 0;
  for (const step of steps) {
    const n = step.n;
    const labels = [];
    if (n === 1) labels.push('Старт');
    if (at && n === at-1) labels.push('Предыдущий');
    if (at && n === at) labels.push('Сейчас');
    if (n === (at ?? 1)+1) labels.push('Далее');
    if (n === total) labels.push('Финиш');
    if (!labels.length) continue;
    const item = node(list,'li');
    if (n === at) item.setAttribute('aria-current','step');
    if (at && n < at) item.className = 'route-past';
    if (n-last > 1) item.classList.add('route-gap');
    last = n;
    node(item,'span',String(n),'route-index');
    node(item,'b',labels.join(' · '));
    node(item,'span',step.code,'route-code');
    node(item,'div',stepTitle(step));
    node(item,'small',step.roles);
  }
  if (list.children.length < total) {
    const details = node(box,'details');
    node(details,'summary','Все шаги процесса ('+total+')');
    const all = node(details,'ol');
    for (const step of steps) {
      const row = node(all,'li',step.code+' · '+stepTitle(step)+' — '+step.roles);
      if (step.n === at) row.setAttribute('aria-current','step');
    }
  }
}
