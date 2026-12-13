(() => {
  const card = document.querySelector('.po-card');
  const dialog = card.querySelector('dialog');
  const error = card.querySelector('[role=alert]');
  const apply = dialog.querySelector('[data-apply]');
  const back = dialog.querySelector('[data-back]');
  const form = card.querySelector('.bill-form');
  let action, body;
  back.onclick = () => dialog.close();
  dialog.oncancel = e => { if (apply.disabled) e.preventDefault(); };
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
    date.onchange = () => { due.min = date.value; };
    file.onchange = () => file.setCustomValidity(file.files[0]?.size > 5242880 ? 'Выберите файл до 5 МБ.' : '');
    form.onsubmit = e => {
      e.preventDefault();
      const data = new FormData(form);
      data.set('action','add');
      if (!file.files.length) data.delete('file');
      const amount = Number(data.get('amount')).toLocaleString('ru-RU',{minimumFractionDigits:2});
      confirmAction('Сохранить счёт','Входящий счёт № '+data.get('number')+' на '+amount+' ₽. Оплата не отмечается.',data);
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
