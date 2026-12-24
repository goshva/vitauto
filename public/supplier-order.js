(() => {
  const card = document.querySelector('.po-card');
  const error = card.querySelector('[role=alert]');
  // Диалог добавления счёта — отдельный <dialog>, он есть только когда счёт можно добавить.
  const addDialog = card.querySelector('#bill-add-dialog');
  const addOpen = card.querySelector('#bill-add-open');
  if (addDialog && addOpen) {
    addOpen.onclick = () => addDialog.showModal();
    addDialog.querySelector('[data-bill-close]').onclick = () => addDialog.close();
    if (!('closedBy' in addDialog)) {
      addDialog.addEventListener('click', event => {
        if (event.target !== addDialog) return;
        const rect = addDialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) addDialog.close();
      });
    }
    if (addDialog.hasAttribute('data-auto-open')) addDialog.showModal();
  }
  // Диалог подтверждения действия над заказом.
  const dialog = card.querySelector('.modal');
  const apply = dialog?.querySelector('[data-apply]');
  const back = dialog?.querySelector('[data-back]');
  const form = card.querySelector('.bill-form');
  let action, body;
  if (back) back.onclick = () => dialog.close();
  if (dialog) dialog.oncancel = e => { if (apply.disabled) e.preventDefault(); };
  function confirmAction(title,effect,data,path) {
    body = data;
    action = path;
    error.hidden = true;
    dialog.querySelector('h2').textContent = title+' · '+card.querySelector('h1').firstChild.textContent.trim()+'?';
    dialog.querySelector('p').textContent = effect+' Изменение будет записано в журнал.';
    apply.textContent = title;
    dialog.showModal();
  }
  for (const button of card.querySelectorAll('[data-po-action],[data-billing]')) {
    button.onclick = () => {
      const data = button.dataset.billing ? new FormData() : null;
      if (data) {
        data.set('action',button.dataset.billing);
        if (button.dataset.invoice) data.set('invoice',button.dataset.invoice);
      }
      confirmAction(button.textContent,button.dataset.effect,data,button.dataset.poAction);
    };
  }
  if (form) {
    const {date,due,file} = form.elements;
    const full=form.querySelector('[data-full-order]');
    const prices=Array.from(form.querySelectorAll('[data-bill-item]'));
    const total=form.elements.amount;
    if (full) {
      const list=form.querySelector('[data-price-list]');
      const hundredths=value=>{
        const [whole,fraction='']=value.split('.');
        return BigInt(whole+fraction.padEnd(2,'0'));
      };
      const decimal=n=>String(n/100n)+'.'+String(n%100n).padStart(2,'0');
      const calculate=()=>{
        let sum=0n,complete=true;
        for (const price of prices) {
          const output=price.closest('.bill-line').querySelector('output');
          const valid=/^\d{1,13}(\.\d{1,2})?$/.test(price.value) && Number(price.value)>0;
          price.setCustomValidity(valid?'':'Укажите положительную цену с точностью до копеек.');
          if (!valid) { complete=false; output.textContent='—'; continue; }
          const cents=(hundredths(price.value)*hundredths(price.dataset.qty)+50n)/100n;
          sum+=cents;
          output.textContent=Number(decimal(cents)).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
        }
        total.value=complete?decimal(sum):'';
      };
      list.addEventListener('input',calculate);
      full.onchange=()=>{
        list.hidden=!full.checked;
        total.readOnly=full.checked;
        for (const price of prices) price.disabled=!full.checked;
        if (full.checked) calculate();
        else { total.value=''; total.focus(); }
      };
      calculate();
    }
    date.onchange = () => { due.min = date.value; };
    file.onchange = () => file.setCustomValidity(file.files[0]?.size > 5242880 ? 'Выберите файл до 5 МБ.' : '');
    form.onsubmit = e => {
      e.preventDefault();
      addDialog?.close();
      const data = new FormData(form);
      data.set('action','add');
      if (full?.checked) data.set('items',JSON.stringify(prices.map(p=>({
        id:p.dataset.billItem,version:Number(p.dataset.version),price:p.value
      }))));
      if (!file.files.length) data.delete('file');
      const amount = Number(data.get('amount')).toLocaleString('ru-RU',{minimumFractionDigits:2});
      const scope=full?.checked?' Все позиции заказа · '+prices.length+'.'+
        (form.querySelector('[data-demo-prices]')?' Проверьте цены, подставленные из демозаказов.':'')+
        (prices.some(p=>!p.readOnly)?' Указанные цены будут сохранены в строках без себестоимости.':''):'';
      confirmAction('Сохранить счёт','Входящий счёт № '+data.get('number')+' на '+amount+' ₽.'+scope+' Оплата не отмечается.',data);
    };
  }
  apply.onclick = async () => {
    apply.disabled = back.disabled = true;
    try {
      if (body) body.set('confirmed','true');
      const url = body ? '/ui/supplier-orders/'+card.dataset.order+'/billing' : '/supplier-orders/'+card.dataset.order+'/'+action;
      const res = await fetch(url,{method:'POST',headers:{'If-Match':card.dataset.version},body});
      if (!res.ok) throw Error((await res.json()).message || 'Не удалось изменить заказ.');
      if (body) history.replaceState(null,'','#billing');
      location.reload();
    } catch (e) {
      dialog.close();
      error.hidden = false;
      error.textContent = e.message;
      error.scrollIntoView({block:'center'});
      apply.disabled = back.disabled = false;
    }
  };
})();
