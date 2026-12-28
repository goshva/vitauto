function purchaseOrganization(card,label) {
  const select=document.createElement('select');
  select.name='organizationId';
  select.required=true;
  label.append(select);
  select.add(new Option('Выберите организацию',''));
  for (const o of card.organizations || []) select.add(new Option(o.name,o.id,false,o.preferred || card.organizations.length===1));
  return select;
}

function documentZone(card,label,defaultName) {
  const field=document.createElement('label');
  field.textContent=label+' ';
  const select=document.createElement('select');
  select.name='zoneId';
  select.add(new Option(defaultName,''));
  for(const z of card.zones||[])select.add(new Option(z.name,z.id));
  field.append(select);
  return field;
}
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
  if (t.waitingForKeeper) {
    box.classList.add('keeper-wait');
    box.setAttribute('aria-live','polite');
    add('strong','Ожидание кладовщика');
    add('div',t.seen_at?'Задание просмотрено '+time(t.seen_at):'Кладовщик ещё не просмотрел задание.');
    add('div','Ожидается перемещение '+[Number(t.quantity).toLocaleString('ru-RU'),card.item.unit].filter(Boolean).join(' ')+
      ' · '+t.warehouse+' · '+t.source+' → '+t.destination);
    if (Number(t.balance)<Number(t.quantity)) add('strong','Недостаточный остаток в исходной ячейке.');
    if (card.route?.next?.nodes.includes('M9')) {
      add('div','После перемещения передайте заказ на комплектацию.');
      const button=add('button','🔒 Передать на комплектацию → M9');
      button.type='button';
      button.disabled=true;
      button.dataset.testid='waiting-m9';
    }
    add('small','Карточка обновится автоматически.').dataset.transferStatus='';
    panel.append(box);
    return;
  }
  add('strong','Перемещение · '+(t.done_at?'Выполнено':t.seen_at?'Просмотрено':'Новое задание кладовщику'));
  add('div',t.warehouse+' · '+t.source+' → '+t.destination);
  add('div',[t.name,t.article,t.batch].filter(Boolean).join(' · ')+' · Переместить '+Number(t.quantity));
  if (!t.done_at) {
    add('div','В исходной ячейке '+Number(t.balance)+' · В резерве '+Number(t.reserved)+' · Резерв строки '+Number(t.held));
    if (Number(t.balance)<Number(t.quantity)) add('strong','Недостаточный остаток. Сверьте исходную ячейку.');
  }
  if (t.seen_at) add('small','Просмотрено '+time(t.seen_at)+(t.done_at?' · Выполнено '+time(t.done_at):''));
  if (!t.done_at && t.canAct && !t.seen_at) {
    if (t.adminPlacement) {
      const accept=add('button',t.adminPlacement==='K2'?'Принять задание на размещение':'Принять задание на перемещение');
      accept.type='button';
      accept.dataset.goal='';
      accept.dataset.acceptPlacement='';
      add('small','После просмотра состава заказа задание закрепится за вами. Действие запишется в журнал.');
    } else add('small','Просмотр отметится автоматически, когда вы увидите конец состава заказа.');
  } else if (!t.done_at && t.canAct) {
    const button=add('button',t.adminPlacement==='K2'?'Подтвердить размещение':t.adminPlacement?'Подтвердить перемещение':'Подтвердить выполнение');
    button.type='button';
    button.className='primary';
    button.dataset.goal = '';
    button.dataset.testid='transfer-done';
    const label=document.createElement('label');
    const check=document.createElement('input');
    check.type='checkbox';
    check.onchange=()=>{button.disabled=!check.checked;};
    label.append(check,' Товар перемещён, ячейка и количество проверены');
    button.before(label);
    button.disabled=true;
    button.onclick=async()=>{
      button.disabled=true;
      try { await send('/ui/lines/'+card.id+'/transfer',{taskId:t.id,version:card.version,action:'done',confirmed:true}); }
      finally {button.disabled=!check.checked;}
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
  if (item.process_id==='mixed_order') {
    const info=document.createElement('strong');
    info.textContent='Заказ клиента · '+Number(item.qty)+' · В резерве · '+Number(item.held)+' · Ожидается от поставщика · '+Number(item.quantity);
    panel.append(info);
    if(item.issue) {
      const issue=document.createElement('p');
      issue.textContent='Заблокировано из-за ошибки · '+item.issue;
      panel.append(issue);
      return;
    }
  }
  if (item.canAct && item.supplier_order_id) {
    const link=document.createElement('a');
    link.href='/documents/supplier-orders/'+item.supplier_order_id;
    link.target='_blank';
    link.textContent='Сверить поставку с заказом поставщику';
    panel.append(link);
  }
  const form=document.createElement('form');
  form.className='zone-task';
  panel.append(form);
  if (!item.canAct) {
    form.textContent='Приёмку по УПД подтверждает кладовщик или администратор в карточке строки.';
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
    <small>После приёмки проверьте задание на размещение.</small>
    <button type="submit" data-goal form="card-receipt">Провести приёмку → K2</button>`;
  form.id='card-receipt';
  if(item.package_quantity) {
    const label=document.createElement('label');
    const input=form.elements.quantity;
    input.step=input.min='0.001';
    const toggle=document.createElement('input');
    toggle.type='checkbox';
    toggle.name='packages';
    const factor=Number(item.package_quantity);
    label.append(toggle,' В упаковках по '+factor+' '+item.unit);
    input.closest('label').after(label);
    const output=document.createElement('output');
    label.after(output);
    form.addEventListener('input',()=>{
      input.step=input.min=toggle.checked?'1':'0.001';
      output.textContent='На склад · '+(Number(input.value)*(toggle.checked?factor:1)).toLocaleString('ru-RU')+' '+item.unit;
    });
  }
  const button=form.querySelector('button');
  const validate=()=>{button.disabled=!form.matches(':valid');};
  form.addEventListener('input',validate);
  form.addEventListener('change',validate);
  validate();
  form.querySelector('small').before(documentZone(card,'Зона приёмки','Зона приёмки по умолчанию'));
  form.querySelector('span').textContent=[item.name,item.article,'Ожидается '+Number(item.quantity)+' '+(item.unit||'')].filter(Boolean).join(' · ');
  form.onsubmit=async event=>{
    event.preventDefault();
    event.stopPropagation();
    const data=new FormData(form);
    button.disabled=true;
    try {
      await send('/ui/lines/'+card.id+'/receive',{version:card.version,confirmed:true,
        number:data.get('number'),date:data.get('date'),quantity:data.get('quantity'),packages:data.has('packages'),zoneId:data.get('zoneId')||undefined},form.querySelector('[name=file]').files[0]);
    } finally {validate();}
  };
}

function renderVirtualBuy(panel, card, send) {
  const v=card.virtualBuy;
  drawTimeline(panel,card.timeline,card.step);
  const add=(tag,text,parent=panel)=>{
    const el=document.createElement(tag);
    el.textContent=text;
    parent.append(el);
    return el;
  };
  const money=value=>value==null?'—':Number(value).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
  if (card.step===5) {
    panel.dataset.level='safe';
    add('strong','✓ Виртуальная закупка завершена');
    add('p','A3 · Оплачен. Дополнительных действий не требуется.');
    const payments=add('a','Счета и оплата');
    payments.href='/directories?kind=billing&type=virtual&q='+encodeURIComponent(card.number||'');
    if (v.file) add('br','');
    if (v.file) add('a','Скачать подтверждённый чек').href='/lines/step/evidence/'+v.file;
    return;
  }
  const returned=v.decision==='return';
  const waiting=v.decision==='submit';
  add('strong',returned?'Возвращено менеджеру':'Виртуальная закупка · Ожидает подтверждения');
  if (v.comment) add('p',(returned?'Причина возврата — ':'Комментарий менеджера — ')+v.comment);
  add('p',[v.article,v.name,!v.suppliers && (v.supplier || 'Поставщик не указан')].filter(Boolean).join(' · '));
  let supplier,price,priceError,priceField;
  if (v.suppliers || v.missingLinkedPrice) {
    const editor=add('div','');
    editor.className='virtual-purchase';
    if (v.suppliers) {
      supplier=add('select','',add('label','Поставщик',editor));
      supplier.name='virtualSupplier';
      supplier.add(new Option('Выберите поставщика',''));
      for (const s of v.suppliers) supplier.add(new Option(s.name+(s.virtual?' · виртуальный':''),s.id));
      supplier.value=v.supplier_id || '';
    }
    priceField=add('div','',editor);
    priceField.className='virtual-price-row';
    const priceLabel=add('label','Цена за единицу, ₽',priceField);
    price=add('input','',priceField);
    price.id=priceLabel.htmlFor='virtual-price';
    priceError=add('small','',priceField);
    priceError.id='virtual-price-error';
    priceError.setAttribute('aria-live','polite');
    price.setAttribute('aria-describedby',priceError.id);
    price.name='virtualPrice';
    price.inputMode='decimal';
    price.placeholder='0,00';
    price.maxLength=16;
    price.value=v.cost_price ?? '';
  }
  const summary=add('strong','',priceField || panel);
  summary.setAttribute('aria-live','polite');
  summary.textContent=Number(v.quantity)+' × '+money(v.cost_price)+' = '+money(v.total);
  if (v.status!=='ordered') return void add('p','Сверьте статус строки перед подтверждением.');
  if (v.admin && returned) return void add('p','Дождитесь повторной передачи от менеджера.');
  if (!v.admin && waiting) return void add('p','Передано администратору. Ожидайте подтверждения закупки.');
  let file;
  if (v.admin) {
    const receipt=add('label','');
    receipt.className='virtual-receipt';
    const hint='Необязательно · PDF, JPEG, PNG или WebP до 5 МБ';
    const info=add('span',hint,receipt);
    info.setAttribute('aria-live','polite');
    const trigger=add('span','Прикрепить чек',receipt);
    file=add('input','',trigger);
    file.setAttribute('aria-label','Прикрепить чек');
    file.title=hint;
    file.onchange=()=>{
      const name=file.files[0]?.name;
      info.textContent=name || hint;
      file.title=name ? name+' · '+hint : hint;
    };
    file.type='file';
    file.accept='application/pdf,image/jpeg,image/png,image/webp';
  }
  const actions=add('div','');
  actions.className='virtual-actions';
  const commentLabel=add('label',v.admin?'Комментарий':'Комментарий администратору',actions);
  const comment=add('input','',commentLabel);
  const commentHint=v.admin ? add('small','Обязателен для возврата',actions) : null;
  if (commentHint) {
    actions.classList.add('virtual-return');
    commentHint.id='virtual-comment-hint';
    commentHint.setAttribute('aria-live','polite');
    comment.setAttribute('aria-describedby',commentHint.id);
    comment.addEventListener('input',()=>{
      commentHint.textContent=comment.value.trim() ? '' : 'Обязателен для возврата';
      comment.removeAttribute('aria-invalid');
    });
  }
  comment.maxLength=500;
  const error=add('p','',actions);
  error.setAttribute('role','alert');
  const amount=()=>price ? price.value.trim().replace(',','.') : String(v.cost_price ?? '');
  const validPrice=()=>/^\d{1,13}(\.\d{1,2})?$/.test(amount()) && Number(amount())>0;
  const selected=()=>supplier ? v.suppliers.find(s=>s.id===supplier.value)?.name : v.supplier;
  function update(button) {
    const problems=[];
    if (!v.name) problems.push('Привяжите товар.');
    if (!(Number(v.quantity)>0)) problems.push('Проверьте количество.');
    if (!selected()) problems.push('Выберите поставщика.');
    const total=validPrice()?Math.round(Number(v.quantity)*Number(amount())*100)/100:null;
    const priceMessage = total===null ? 'Укажите цену больше нуля с точностью до копеек.'
      : total===0 ? 'Сумма закупки должна быть больше нуля.' : '';
    if (priceError) priceError.textContent=priceMessage;
    else if (priceMessage) problems.push(priceMessage);
    summary.textContent=Number(v.quantity)+' × '+money(validPrice()?amount():null)+' = '+money(total);
    error.textContent=problems.join(' ');
    if (supplier) supplier.setAttribute('aria-invalid', String(!selected()));
    if (price) {
      price.setAttribute('aria-invalid', String(!!priceMessage));
      if (priceMessage) problems.push(priceMessage);
    }
    button.disabled=problems.length>0;
    button.title=button.disabled ? problems.join(' ') : 'К цели';
  }
  const action=(decision,label)=>{
    const button=add('button',label,actions);
    error.before(button);
    button.type='button';
    lineWarnings.label(button,'virtual.'+decision,label);
    if (decision==='return') button.classList.add('reverse-action');
    if (decision!=='return') {
      button.dataset.goal = '';
      update(button);
      if (supplier) {
        supplier.onchange=()=>{
          price.value=supplier.value===v.supplier_id ? v.cost_price ?? '' : '';
          update(button);
          if (selected() && !validPrice()) price.focus();
        };
      }
      if (price) price.oninput=()=>update(button);
      comment.oninput=()=>update(button);
    }
    button.onclick=async()=>{
      if (decision!=='return') {
        update(button);
        if (button.disabled) return;
      }
      const attachment=decision==='approve'?file.files[0]:null;
      const note=comment.value.trim();
      if (decision==='return' && !note) {
        commentHint.textContent='Укажите причину возврата.';
        comment.setAttribute('aria-invalid','true');
        return comment.focus();
      }
      const approve=decision==='approve';
      const effect=approve?(attachment?'Чек сохранится в карточке. ':'')+'Статус изменится на «Оплачен».'
        : decision==='return'?'Причина возврата — '+note:'Закупка появится в задачах администратора.';
      const review=returned?'Возвращено менеджеру':waiting?'Передано администратору':'Ожидает подтверждения';
      const result=approve?'Подтверждено':decision==='return'?'Возвращено менеджеру':'Передано администратору';
      const purchase=price && decision!=='return' ? {supplierId:supplier?.value ?? v.supplier_id,price:amount()} : undefined;
      const changes=purchase ? [['Поставщик',v.supplier || 'Не указан',selected()],
        ['Цена за единицу',money(v.cost_price),money(purchase.price)]] : [];
      if (!await lineWarnings.ask(button,label+'?',review,result,effect,card.number,{
        field:'Согласование',item:[v.article,v.name,decision==='return'?'Изменения цены и поставщика не сохранятся.':summary.textContent].filter(Boolean).join(' · '),
        extra:[...changes,['Статус',card.statusTitle,approve?'Оплачен':card.statusTitle],['Этап','M13',approve?'A3':'M13']]
      })) return;
      if (button.isConnected) await send('/ui/lines/'+card.id+'/virtual-buy',
        {decision,version:card.version,comment:note,confirmed:true,purchase},attachment);
    };
  };
  if (v.admin) {
    action('approve','Подтвердить закупку и провести');
    action('return','Вернуть менеджеру');
  } else action('submit',returned?'Передать повторно':'Передать администратору');
}

function renderDispatch(panel,card,send) {
  const {stage,document:doc,prepare,issue}=card.dispatch;
  drawTimeline(panel,card.timeline,card.step);
  const add=(tag,text)=>{
    const el=document.createElement(tag);
    el.textContent=text;
    panel.append(el);
    return el;
  };
  if (doc) {
    add('strong','Отгрузочная ведомость № '+doc.number+' · строк '+doc.affected);
    for (const [title,suffix] of [['Открыть ведомость',''],['Печать','/print']]) {
      const link=add('a',title);
      link.href='/documents/shipments/'+doc.id+(suffix || '?fromLine='+encodeURIComponent(card.id));
      if (suffix) {
        link.target='_blank';
        link.rel='noopener';
      }
    }
  }
  if (stage==='M12') {
    if (!prepare) return add('p','Менеджер оформляет ведомость и передаёт её кладовщику.');
    if (!doc || !doc.number?.trim()) return add('p','Укажите дату и сформируйте ведомость в данных этапа. В неё войдёт только эта строка.');
    if (card.route.blocks.length) return add('p',card.route.blocks.join(' '));
  } else {
    if (!issue) return add('p','Ведомость у кладовщика. Списание произойдёт после подтверждения выдачи.');
    if (!doc || doc.status!=='new') return add('p','Нет открытой ведомости. Проверьте документ с менеджером.');
    if (doc.affected!==1) {
      const link=add('a','Проверить и отгрузить все строки ведомости');
      link.href='/documents/shipments?document='+doc.id;
      return;
    }
  }
  const summary=[card.item.article,card.item.name,Number(card.item.quantity)+' '+(card.item.unit || '')].filter(Boolean).join(' · ');
  add('p',summary);
  const button=add('button',issue?'Подтвердить отгрузку и списать товар':'Передать кладовщику → K5');
  button.type='button';
  const zone=issue?documentZone(card,'Зона выдачи','По ведомости и резервам'):null;
  if(zone)button.before(zone);
  button.dataset.goal = '';
  button.dataset.testid=issue?'confirm-dispatch':'handoff-dispatch';
  lineWarnings.label(button,issue?'shipment.issue':'shipment.handoff',button.textContent);
  button.onclick=async()=>{
    if (!await lineWarnings.ask(button,issue?'Подтвердить фактическую выдачу товара?':'Передать строку кладовщику?',
      issue?card.statusTitle:stage,issue?'Отгружен':'K5',issue?'Товар будет списан со склада, резерв снят.':
      'Строка перейдёт на K5 без списания. Выдачу подтвердит кладовщик.',card.number,
      {field:issue?'Статус':'Этап',item:'Ведомость № '+doc.number+' · '+summary})) return;
    if (!button.isConnected) return;
    if (issue) {
      const selected=zone.querySelector('select').value;
      await send('/shipments/'+doc.id+'/ship'+(selected?'?zoneId='+encodeURIComponent(selected):''),{confirmed:true});
    }
    else await send('/lines/step',{dir:'next',confirmed:true,line:{id:card.id,version:card.version,process:card.process,step:card.step}});
  };
}

function renderCustomerReceipt(panel,card,send) {
  drawTimeline(panel,card.timeline,card.step);
  const box=document.createElement('section');
  box.className='zone-task';
  panel.append(box);
  const add=(tag,text,parent=box)=>{
    const el=document.createElement(tag);
    el.textContent=text;
    parent.append(el);
    return el;
  };
  box.classList.add('customer-receipt');
  add('strong','Получение товара клиентом');
  if (!card.customerReceipt.canConfirm || !card.route)
    return add('p','Получение по этой строке отмечает менеджер или администратор после ответа клиента.');
  if (card.route.blocks.length) return add('p',card.route.blocks.join(' '));
  const item=card.item;
  add('div','Отгрузка № '+card.customerReceipt.number+' · '+item.article+' · '+Number(item.quantity)+' '+item.unit);
  add('small','Свяжитесь с клиентом. Если ответа нет или есть расхождения, оставьте строку на N2a.');
  const fields=add('div','');
  fields.className='receipt-fields';
  const method=add('select','',add('label','Как клиент подтвердил получение',fields));
  add('option','Не указано',method).value='';
  for (const name of ['Телефон','Электронная почта','Мессенджер','Лично','Подписанный документ'])
    add('option',name,method);
  const comment=add('textarea','',add('label','Комментарий (необязательно)',fields));
  comment.maxLength=500;
  comment.rows=1;
  const label=add('label','');
  label.className='receipt-confirm';
  const check=add('input','',label);
  check.type='checkbox';
  label.append(' Клиент подтвердил получение всего количества по строке №'+card.position);
  const button=add('button','Подтвердить получение → M15 + K7');
  button.type='button';
  button.className='primary';
  button.dataset.goal = '';
  button.dataset.testid='confirm-customer-receipt';
  check.onchange=()=>{
    button.disabled=!check.checked;
    button.title=check.checked?'К цели':'Отметьте, что клиент подтвердил получение всего количества.';
  };
  check.onchange();
  button.onclick=async()=>{
    if (!check.checked || button.disabled) return;
    button.disabled=true;
    try {
      await send('/lines/step',{dir:'next',confirmed:true,
        customerReceipt:{received:true,method:method.value||undefined,comment:comment.value.trim()||undefined},
        line:{id:card.id,version:card.version,process:card.process,step:card.step}});
    } finally { button.disabled=!check.checked; }
  };
}

function supplierOrderUrl(order,lineId) {
  return '/documents/supplier-orders/'+encodeURIComponent(order.id)+'?fromLine='+encodeURIComponent(lineId);
}

function billingUrl(order,lineId,addInvoice=false) {
  return supplierOrderUrl(order,lineId)+(addInvoice?'&addInvoice=1':'')+'#billing';
}

function renderBilling(panel,card,send) {
  const order=card.supplierOrder;
  const add=(tag,text)=>{
    const el=document.createElement(tag);
    el.textContent=text;
    panel.append(el);
    return el;
  };
  function hint(before,after,addInvoice=false) {
    const row=add('p',before);
    const link=document.createElement('a');
    link.href=billingUrl(order,card.id,addInvoice);
    link.textContent='Счета и оплата';
    link.title='Открыть '+order.number;
    row.append('«',link,'»',after);
  }
  const preview=order.preview;
  if (!preview) return hint('Откройте раздел ',' в заказе поставщику.');
  const {bills,positions,snapshot,next}=preview;
  const money=amount=>Number(amount).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
  const states={draft:'Черновик',sent:'На оплате',paid:'Оплачен'};
  const confirmed=order.status==='confirmed';
  add('strong',confirmed?'✓ Заказ поставщику подтверждён':order.status==='new'?'Заказ ожидает подтверждения':
    order.status==='received'?'Заказ получен':'Заказ отменён');
  for (const b of bills) {
    const row=add('p','✓ ');
    const link=document.createElement('a');
    link.href='/invoices?number='+encodeURIComponent(b.number)+'#invoice-'+encodeURIComponent(b.id);
    link.target='_blank';
    link.rel='noopener';
    link.title='Открыть счёт в новой вкладке';
    link.textContent='Счёт № '+b.number;
    row.append(link,' · '+[b.date,b.amount==null?'Сумма не указана':money(b.amount),states[b.status]||b.status].filter(Boolean).join(' · '));
  }
  if (!confirmed) {
    if (order.status==='new') {
      const p=add('p','');
      const link=document.createElement('a');
      link.href=supplierOrderUrl(order,card.id)+'#order-head';
      link.textContent='Открыть заказ поставщику';
      p.append('После согласования с поставщиком ',link,' и нажмите «Подтвердить заказ».');
    } else {
      add('p','Проверьте состояние заказа у поставщика.');
    }
    return;
  }
  if (!bills.length) return hint('Откройте ',' и заполните форму «Добавить счёт».',true);
  if (bills.some(b=>!(Number(b.amount)>0))) return hint('Проверьте суммы входящих счетов в разделе ','.');
  const advancing=card.billing==='M7';
  if (advancing) {
    if (preview.hasP1 || bills.some(b=>b.status==='draft'))
      return hint('В заказе ещё есть строки на P1 или черновики счетов. Откройте ',' для проверки.');
    if (!bills.every(b=>b.status==='paid'))
      return hint('После фактической оплаты откройте ',' и нажмите «Подтвердить оплату».');
  }
  if (advancing ? !next : !snapshot) return hint('Обновите карточку и проверьте связанные строки в разделе ','.');
  panel.dataset.level='safe';
  add('p',advancing?'Оплата подтверждена. На следующий этап перейдут связанные строки заказа на M7.':
    bills.some(b=>b.status==='draft')?'Передайте счета и строки заказа на контроль оплаты.':
    'Счета уже переданы. Осталось перевести строки заказа на контроль оплаты.');
  const scope=positions.map(l=>(l.operation==='purchase'?'Закупка':'Продажа')+' №'+l.position).join(', ');
  add('small',scope);
  const button=add('button',advancing?'Следующий шаг → '+next.title:'Передать на оплату → M7');
  button.type='button';
  const action=advancing?'next':'send';
  button.dataset.goal = '';
  lineWarnings.label(button,'billing.'+action,button.textContent);
  button.onclick=async()=>{
    const total=money(bills.reduce((sum,b)=>sum+Number(b.amount),0));
    if (!await lineWarnings.ask(button,advancing?'Завершить контроль оплаты?':'Передать на оплату?',
      advancing?'M7 · Контроль оплаты':'P1 · Обработка заказа',advancing?next.title:'M7 · Контроль оплаты',
      scope+(advancing?'. Строки перейдут на следующий этап. Повторной оплаты не будет.':
        '. Денежный перевод не выполняется. Факт оплаты подтверждается отдельно.'),
      order.number+' · Сумма счетов '+total+'.')) return;
    if (button.isConnected) await send('/ui/supplier-orders/'+order.id+'/billing',
      {action,confirmed:'true',snapshot:advancing?next.snapshot:snapshot});
  };
}

// TODO(АРМ): Разделить М4 на проверку потребности, сравнение предложений и подтверждение закупки. Показывать созданный заказ и следующий шаг.
function addStockRefresh(parent, refresh, label='Обновить остаток') {
  const box=document.createElement('div');
  box.className='stock-refresh';
  const button=document.createElement('button');
  button.type='button';
  button.textContent=label;
  button.onclick=refresh;
  const status=document.createElement('span');
  status.setAttribute('role','status');
  status.dataset.updated=new Date().toLocaleTimeString('ru-RU');
  status.textContent='Обновлено в '+status.dataset.updated;
  box.append(button,status);
  parent.append(box);
}

function renderMixedPurchase(panel,card,send,refreshStock) {
  const {stock,buy}=card.route.mixed;
  const qty=n=>[n.toLocaleString('ru-RU'),card.item.unit].filter(Boolean).join(' ');
  const money=n=>n.toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
  const add=(tag,text,parent=panel)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    parent.append(node);
    return node;
  };
  add('strong',stock?'Частичный резерв и закупка':'Требуется закупка');
  add('p',stock?'На M3 зарезервируем '+qty(stock)+'. Для оставшихся '+qty(buy)+' создадим отдельную строку на M4.':
    'Свободного остатка нет. На M4 оформим заказ на '+qty(buy)+' без резерва.');
  const vendors=card.vendors || [];
  if (vendors.length) {
    const row=add('div','');
    row.className='virtual-purchase';
    const organization=purchaseOrganization(card,add('label','Организация',row));
    const select=add('select','',add('label','Поставщик и срок поставки',row));
    for (const [i,v] of vendors.entries()) select.add(new Option(v.name+(v.offerId?' · '+money(Number(v.price))+
      (v.days==null?'':' · '+v.days+' дн.'):' · указать цену'),String(i)));
    const price=add('input','',add('label','Цена за единицу, ₽',row));
    price.inputMode='decimal';
    price.maxLength=16;
    const summary=add('p','');
    summary.setAttribute('aria-live','polite');
    const action=stock?'Зарезервировать и закупить остаток':'Создать закупку → M4';
    const button=add('button',action);
    button.type='button';
    button.dataset.goal = '';
    button.dataset.testid='mixed-buy';
    lineWarnings.label(button,'mixed.buy.'+(stock?'partial':'all'),action);
    const amount=()=>price.value.trim().replace(',','.');
    const update=()=>{
      button.disabled=!/^\d{1,13}(\.\d{1,2})?$/.test(amount()) || !(Number(amount())>0);
      summary.textContent=button.disabled?'Укажите закупочную цену.':qty(buy)+' × '+money(Number(amount()))+' = '+money(buy*Number(amount()));
    };
    select.onchange=()=>{
      const v=vendors[select.selectedIndex];
      price.readOnly=!!v.offerId;
      price.value=v.price ?? '';
      update();
    };
    price.oninput=update;
    select.onchange();
    button.onclick=async()=>{
      const v=vendors[select.selectedIndex];
      if (!organization.reportValidity()) return;
      const mixedBuy={organizationId:organization.value,stock,buy,supplierId:v.id,offerId:v.offerId,days:v.days,price:amount()};
      if (!await lineWarnings.ask(button,'Создать закупку?', 'M2',stock?'M3 и новая строка M4':'M4',
        'Будет создан черновик заказа поставщику. Переход на P1 выполняется отдельно.',card.number,{
          item:[card.item.article,card.item.name,summary.textContent].filter(Boolean).join(' · '),
          extra:[['Резерв',qty(0),qty(stock)],['В закупку',qty(0),qty(buy)],
            ['Поставщик закупки','Не выбран',v.name],['Заказ поставщику','Не создан','Черновик']]
        })) return;
      if (button.isConnected) await send('/lines/step',{dir:'next',confirmed:true,reserve:stock>0,mixedBuy,
        line:{id:card.id,version:card.version,process:card.process,step:card.step}});
    };
  } else add('p','Нет действующих поставщиков.');
  const supply=add('a','Проверить снабжение');
  supply.href='/supply?filter=all#supply-'+card.id;
  supply.target='_blank';
  addStockRefresh(panel,refreshStock);
}

function renderReservation(panel,card,send,refreshStock) {
  const r=card.reservation;
  if(!r){
    if(card.reserveHint){
      const hint=document.createElement('small');
      hint.textContent=card.reserveHint;
      panel.append(hint);
    }
    return;
  }
  const box=document.createElement('section');
  box.className='reservation-controls';
  const add=(tag,text)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    box.append(node);
    return node;
  };
  const act=(title,path,params,question)=>{
    const btn=add('button',title);
    btn.type='button';
    if (path==='/order-actions/release' || path==='/order-actions/reselect') btn.classList.add('reverse-action');
    btn.onclick=async()=>{
      if(confirm([card.number,card.item.article,question()].filter(Boolean).join('\n')))
        await send(path,{lineId:card.id,version:card.version,...params()});
    };
    return btn;
  };
  panel.append(box);
  add('strong','Резерв по строке');
  add('p','Нужно '+r.quantity+' · Свободно '+r.free+' · В резерве '+r.held);
  if(r.held){
    add('p','Владелец резерва · '+(r.owners.join(', ')||'не определён'));
    if(r.canRelease)act('Снять резерв','/order-actions/release',()=>({}),()=>'Освободить весь резерв строки ('+r.held+')?');
    else add('small','Снять резерв может только его владелец до начала складских операций.');
    return;
  }
  if(!r.canEdit){add('small','Изменить строку может автор заказа или администратор.');return;}
  if(r.canReturn){
    add('small','Закупка ещё не оформлена. Для исправления детали или резерва вернитесь к подбору.');
    act('Вернуться к подбору M2','/order-actions/reselect',()=>({}),()=>'Вернуть строку на M2 без закупки?');
    return;
  }
  if(r.canReserve){
    const select=add('select','');
    select.setAttribute('aria-label','Выбрать зону резерва');
    select.add(new Option('Все зоны · '+r.free,''));
    for (const z of r.zones)select.add(new Option(z.name+' · '+z.free,z.id));
    const take=()=>Math.min(r.quantity,r.free,r.zones.find(z=>z.id===select.value)?.free??r.free);
    const rest=()=>Number((r.quantity-take()).toFixed(3));
    const preview=add('p','');
    const submit=act('Зарезервировать','/supply/available',
      ()=>({zoneId:select.value||undefined,full:!rest(),expectedQty:take()}),
      ()=>select.selectedOptions[0].text+'\n'+preview.textContent+' Подтвердить?');
    submit.dataset.goal = '';
    select.onchange=()=>{
      preview.textContent='В резерв '+take()+' · К дозаказу '+rest()+'.';
      submit.textContent=rest()?'Зарезервировать доступное и создать дозаказ':'Зарезервировать';
    };
    select.onchange();
  } else add('small','Свободного остатка нет. Резерв невозможен до поступления товара.');
  addStockRefresh(box,refreshStock);
}

function renderWorkOrderLink(panel, card, send) {
  const work = card.workOrderLink;
  if (work.linked) {
    const link = document.createElement('a');
    link.href = '/documents/work-orders/' + encodeURIComponent(work.linked);
    link.textContent = 'Открыть связанный заказ-наряд';
    panel.append(link);
    return;
  }
  const box = document.createElement('section');
  box.className = 'work-order-link';
  panel.append(box);
  if (work.hint) {
    box.textContent = work.hint;
    return;
  }
  const context = [work.customer, work.car].filter(Boolean).join(' · ');
  const info = document.createElement('strong');
  info.textContent = context;
  box.append(info);
  const select = document.createElement('select');
  if (work.orders.length) {
    const label = document.createElement('label');
    label.textContent = 'Заказ-наряд';
    select.add(new Option('Выберите заказ-наряд', ''));
    for (const order of work.orders) select.add(new Option(order.number+' · '+order.date, order.id));
    if (work.orders.length === 1) select.selectedIndex = 1;
    label.append(select);
    box.append(label);
  } else {
    const empty = document.createElement('p');
    empty.textContent = 'Нет доступных открытых заказов-нарядов для этого автомобиля и заказчика.';
    box.append(empty);
  }
  function action(create) {
    const button = document.createElement('button');
    button.type = 'button';
    const title = create ? 'Создать заказ-наряд и связать' : 'Связать с заказом-нарядом';
    button.textContent = title;
    if (!create || !work.orders.length) button.dataset.goal = '';
    if (!create) {
      select.onchange = () => {
        button.disabled = !select.value;
        button.title = button.disabled ? 'Выберите заказ-наряд' : 'К цели';
      };
      select.onchange();
    }
    button.onclick = async () => {
      const target = create ? {kind:'create'} : {kind:'existing',id:select.value};
      const order = create ? 'Новый заказ-наряд' : select.selectedOptions[0].text;
      if (!confirm(title+'?\n'+context+'\n'+order+'\n'+card.item.name)) return;
      button.disabled = true;
      try {
        await send('/ui/lines/'+card.id+'/work-order', {version:card.version,carId:work.carId,target,confirmed:true});
      } finally { button.disabled = !create && !select.value; }
    };
    box.append(button);
  }
  if (work.orders.length) action(false);
  action(true);
}

function renderLineProcess(panel, card, send, refreshStock) {
  const r = card.route;
  panel.replaceChildren();
  panel.hidden = false;
  panel.dataset.level = 'idle';
  if (card.received) {
    const note=document.createElement('p');
    note.textContent=['Получение клиентом подтверждено',new Date(card.received.at).toLocaleString('ru-RU'),
      card.received.login,card.received.method,card.received.comment].filter(Boolean).join(' · ');
    panel.append(note);
  }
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
  if (card.pairedSale) {
    const link=document.createElement('a');
    link.href='/line?card='+encodeURIComponent(card.pairedSale);
    link.textContent='Открыть связанную продажу для приёмки и размещения';
    panel.append(link);
    drawTimeline(panel,card.timeline,card.step);
    return;
  }
  if (card.transfer) {
    renderTransfer(panel,card,send);
    if (!card.transfer.done_at) {
      if (r?.waitingLine) {
        const link=document.createElement('a');
        link.href='/line?card='+encodeURIComponent(r.waitingLine);
        link.textContent='Открыть закупочную часть заказа';
        panel.append(link);
      }
      if (card.timeline) drawTimeline(panel,card.timeline,card.step,r?.next?.n);
      return;
    }
  }
  if (card.customerReceipt) return renderCustomerReceipt(panel,card,send);
  if (card.virtualBuy) return renderVirtualBuy(panel,card,send);
  if (card.receiving) return renderReceipt(panel,card,send);
  if (card.task) {
    const link = document.createElement('a');
    link.href = '/documents/picking/'+card.task+'?fromLine='+encodeURIComponent(card.id);
    link.textContent = 'Открыть задание на комплектацию';
    panel.append(link);
  }
  if (card.supplierOrder) {
    const link = document.createElement('a');
    const order=card.supplierOrder;
    const docUrl=supplierOrderUrl(order,card.id)+'#order-head';
    link.href = card.billing && order.status!=='new'
      ? billingUrl(order,card.id,order.status==='confirmed' && order.preview?.bills.length===0)
      : docUrl;
    link.textContent = (card.billing && order.status!=='new' ? 'Счета и оплата · ' : 'Заказ поставщику · ')+(card.supplierOrder.number || 'Открыть');
    panel.append(link);
  }
  if (card.dispatch && (card.dispatch.stage==='M12' || card.dispatch.document?.status!=='shipped'))
    return renderDispatch(panel,card,send);
  if (!r || card.intake || (card.billing && card.supplierOrder)) {
    if (card.timeline) drawTimeline(panel,card.timeline,card.step);
    else panel.textContent = card.statusTitle + ' · Процесс не назначен';
    if (card.billing && card.supplierOrder) renderBilling(panel,card,send);
    if (card.catalog) renderLineCatalog(panel,card,send);

    if (card.intake) {
      const button = document.createElement('button');
      const ready = document.createElement('strong');
      ready.textContent='✓ Заказ клиента найден. Заявку можно принять.';
      panel.dataset.level='safe';
      panel.append(ready);
      button.type = 'button';
      button.dataset.goal = '';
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
    button.dataset.goal = '';
    button.disabled = true;
    select.onchange = () => {
      const choice = r.choices.find(x => x.id === select.value);
      button.disabled = !choice;
      preview.replaceChildren();
      if (choice) drawTimeline(preview,choice.timeline,null);
      if (choice) lineWarnings.label(button,'assign.'+choice.id,'Назначить процесс');
    };
    button.onclick = async () => {
      if (await lineWarnings.ask(button,'Назначить процесс?', 'Без процесса',select.selectedOptions[0].text,effect,context,
        {field:'Процесс',extra:[['Этап','Не назначен',label(r.choices.find(x=>x.id===select.value).first)]]}))
        await send('/lines/'+card.id+'/process',{processId:select.value,version:card.version,confirmed:true});
    };
    return;
  }
  drawTimeline(panel,card.timeline,card.step,r.next?.n);
  add('small',(card.reservation && r.current.nodes.includes('M2')?'Подбор номенклатуры.':r.current.note) + ' Статус строки — «'+card.statusTitle+'».');
  if (!r.next) {
    if (card.documentControl) {
      add('p','Проверьте подписанный оригинал для каждой строки ведомости и отметьте подпись в данных этапа.');
      const link=add('a','Открыть ведомость для закрытия');
      link.href='/documents/shipments?document='+card.documentControl;
      return;
    }
    add('p','Последний узел маршрута. Следующего шага нет.');
    return;
  }

  if (card.catalog) renderLineCatalog(panel,card,send);

  if(card.reservation && r.current.nodes.includes('M2') && r.next.nodes.includes('M3'))return;
  if (card.serviceReserve) {
    add('strong','Резерв для услуги не требуется');
    for (const text of r.blocks) add('p',text);
    if (card.serviceReserve.work) {
      add('a','Открыть заказ-наряд').href='/documents/work-orders/'+card.serviceReserve.work;
      for (const part of card.serviceReserve.parts) {
        const open=add('button','Открыть деталь · '+[part.name,part.article,part.quantity,part.unit].filter(Boolean).join(' '));
        open.type='button';
        open.className='open-line-card';
        open.dataset.line=part.workPartId;
      }
    }
    return;
  }
  if (r.mixed && !r.mixed.existing && !r.blocks.length) return renderMixedPurchase(panel,card,send,refreshStock);
  if (r.waitingLine) {
    const link=add('a','Открыть закупочную часть заказа');
    link.href='/line?card='+encodeURIComponent(r.waitingLine);
    addStockRefresh(panel,refreshStock,'Обновить состояние');
  }
  if (card.purchase) {
    const p = card.purchase;
    if (p.error) { add('p',p.error); return; }
    if (p.suppliers) {
      const part = [p.name,p.article,'Количество '+Number(p.quantity)].filter(Boolean).join(' · ');
      add('strong','Новая закупка');
      add('p',part);
      if (!p.suppliers.length) { add('p','Нет действующих поставщиков.'); return; }
      const organization=purchaseOrganization(card,add('label','Организация'));
      const label = add('label','Поставщик');
      const select = document.createElement('select');
      select.name = 'supplierId';
      label.append(select);
      select.add(new Option('Выберите поставщика',''));
      for (const supplier of p.suppliers) select.add(new Option(supplier.name,supplier.id));
      select.value = p.selected || '';
      const button = add('button','Создать закупку');
      button.dataset.goal = '';
      lineWarnings.label(button,'purchase.create','Создать закупку');
      const refresh = () => { button.disabled = !select.value; };
      select.onchange = refresh;
      refresh();
      button.onclick = async () => {
        const supplierId = select.value;
        if (!supplierId || !organization.reportValidity()) return;
        const quantity = [Number(p.quantity).toLocaleString('ru-RU'),card.item.unit].filter(Boolean).join(' ');
        const money = value => Number(value).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
        const price = p.costPrice == null ? 'Не указана' : money(p.costPrice);
        const total = p.costSum == null ? 'Не рассчитана' : money(p.costSum);
        const stage = card.nodes.join(' + ');
        if (!await lineWarnings.ask(button,'Создать закупку?',p.supplierName || 'Не назначен',select.selectedOptions[0].text,
          'Заказ будет создан только для этой строки. Цена берётся из строки. Переход на P1 выполняется отдельно.',
          card.number || 'Строка заказа',{
            field:'Поставщик',item:[p.article,p.name].filter(Boolean).join(' · '),action:'Создать закупку',
            extra:[['Организация','—',organization.selectedOptions[0].text],['Заказ поставщику','Не создан','Будет создан'],['Количество',quantity,quantity],
              ['Цена за единицу',price,price],['Сумма закупки',total,total],
              ['Статус',card.statusTitle,card.statusTitle],['Этап',stage,stage]]
          })) return;
        button.disabled = true;
        try { await send('/supplier-orders',{lineId:card.id,supplierId,organizationId:organization.value,cardVersion:card.version,confirmed:true}); }
        finally { refresh(); }
      };
      return;
    }
    if (!p.number || p.state === 'cancelled') {
      add('p','Связанный заказ отменён или недоступен. Проверьте документ закупки.');
      return;
    }
    if (!card.supplierOrder) add('strong','Заказ поставщику · '+p.number);
  }
  const level = {blocked:'Требуется связанная операция',warning:'Требуется подтверждение',safe:'Без изменения статуса и остатков'};
  add('strong',r.shortage?'Недостаточно свободного остатка':level[r.level]);
  for (const text of [...r.blocks,...r.warnings]) add('p',text);
  if (r.shortage) {
    const link=add('a','Проверить снабжение');
    link.href='/supply?filter=all#supply-'+card.id;
    link.target='_blank';
    link.rel='noopener';
    add('br','');
    addStockRefresh(panel,refreshStock);
  }
  for (const doc of r.docs) add('small',doc.title + (doc.linked ? ' · документ найден' : ' · требуется подтверждение'));
  if (r.blocks.length && card.process==='happy' && (r.current.nodes.includes('M12') || r.current.nodes.includes('N2a'))) {
    if (r.current.nodes.includes('M12') && !r.docs.some(d=>d.linked))
      add('p','Администратор заполняет дату и номер отгрузки ниже в карточке и нажимает «Создать черновик».');
    else {
      const link=add('a','Открыть отгрузки');
      link.href='/documents/shipments';
    }
  }
  if (card.workOrderLink) renderWorkOrderLink(panel,card,send);
  if (r.blocks.length) return;
  const photo = r.current.nodes.includes('K3');
  const upload = photo || r.docs.some(d=>!d.linked) ? add('input','') : null;
  if (upload) {
    upload.type = 'file';
    if (photo) upload.accept = 'image/jpeg,image/png,image/webp';
    upload.setAttribute('aria-label',photo ? 'Фото комплектации (необязательно)' : 'Подтверждающий документ до 5 МБ');
    add('small',photo ? 'Фото необязательно · JPEG, PNG или WebP до 5 МБ' : 'Приложите документ до 5 МБ.');
  }
  const readiness = r.current.nodes.includes('M11') && r.next.nodes.includes('M12');
  const action = r.next.nodes.includes('G3') ? 'Выдать в ремонтную зону → G3' : readiness ? 'Готовность подтверждена → Оформить отгрузочную ведомость'
    : r.next.nodes.includes('M9') ? 'Передать на комплектацию → M9'
    : photo ? 'Подтвердить комплектацию' : r.current.nodes.includes('M9') ? 'Сформировать задание → K3'
    : r.mixed?.existing ? 'Перейти на M4 с существующим заказом'
    : r.current.nodes.includes('M2') && r.next.nodes.includes('M4') ? 'Завершить подбор → M4'
    : card.purchase ? 'Перейти на P1' : r.reserve ? 'Зарезервировать и перейти на M3' : 'Перейти на следующий шаг';
  const button = add('button',action);
  button.type = 'button';
  button.dataset.goal = '';
  if (readiness) button.dataset.testid = 'confirm-readiness';
  if (upload && !photo) {
    button.disabled = true;
    upload.onchange = () => { button.disabled = !upload.files.length; };
  }
  const confirmation = readiness ? 'Строка перейдёт на M12. Ведомость оформляется отдельно. Списания товара не будет.' : r.warnings.join(' ');
  if (confirmation) lineWarnings.label(button,'step.'+card.process+'.'+card.step+(r.reserve?'.reserve':''),action);
  button.onclick = async () => {
    if (confirmation && !await lineWarnings.ask(button,readiness?'Подтвердить готовность к отгрузке?':action+'?',label(r.current),label(r.next),confirmation,context)) return;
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
    'Выбрано строк — '+params.ids.split(',').length+'.',
    {beforeApply:()=>lineWarnings.foldRows(params.ids.split(','))})) return;
  if (!button.isConnected) return;
  button.setAttribute('hx-vals',JSON.stringify({...params,confirmed:true}));
  event.detail.issueRequest(true);
});

function drawTimeline(host, timeline, current, next) {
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
  const box = node(host,'details','','route-map');
  const summary = node(box,'summary');
  const progress = at ? 'Шаг '+at+' из '+total : 'Предпросмотр · шагов '+total;
  summary.setAttribute('aria-label',title+' · '+progress+' · Подробности процесса');
  summary.title = title+' · '+progress;
  const dots = node(summary,'span','','route-dots');
  dots.setAttribute('aria-hidden','true');
  for (const step of steps) {
    const dot = node(dots,'span');
    dot.title = step.code+' · '+stepTitle(step)+' — '+step.roles;
    if (at && step.n < at) dot.className = 'route-past';
    if (step.n === at) dot.setAttribute('aria-current','step');
  }
  const head = node(summary,'span','','route-heading');
  node(head,'strong',title);
  node(head,'span',progress);
  const scroll = node(box,'div','','route-scroll');
  const list = node(scroll,'ol','','route-track');
  box.addEventListener('toggle', () => {
    if (!box.open) return;
    const active = list.querySelector('[aria-current="step"]');
    if (!active) return;
    const rect = active.getBoundingClientRect();
    scroll.scrollLeft += rect.left - scroll.getBoundingClientRect().left + (rect.width - scroll.clientWidth) / 2;
  });
  list.setAttribute('aria-label','Этапы процесса');
  let last = 0;
  for (const step of steps) {
    const n = step.n;
    const labels = [];
    if (n === 1) labels.push('Старт');
    if (at && n === (timeline.previous ?? at-1)) labels.push('Предыдущий');
    if (at && n === at) labels.push('Сейчас');
    if (n === (next ?? (at ?? 1)+1)) labels.push('Далее');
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
    details.open = true;
    node(details,'summary','Все шаги процесса ('+total+')');
    const all = node(details,'ol');
    for (const step of steps) {
      const row = node(all,'li',step.code+' · '+stepTitle(step)+' — '+step.roles);
      if (step.n === at) row.setAttribute('aria-current','step');
    }
  }
}
