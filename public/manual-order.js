(() => {
  const form=document.querySelector('[data-testid=import-form]');
  if (!form) return;
  const section=form.closest('.sheet-manual');
  const preview=section.querySelector('[data-manual-preview]');
  const errors=section.querySelector('[data-manual-errors]');
  const create=preview.querySelector('button');
  const body=preview.querySelector('tbody');
  const inputs=['urgency','vehiclePlate','territory','name','article','qty','unit']
    .map(name=>form.elements.namedItem(name));
  const qty=form.elements.qty;
  const rows=[];
  let editing=-1;
  let saving=false;
  const parties=()=>document.querySelector('[data-testid=paste-form]');
  function render() {
    errors.replaceChildren();
    preview.hidden=!rows.length;
    preview.querySelector('h3').textContent='Предпросмотр заказа · позиций '+rows.length;
    body.replaceChildren();
    rows.forEach((values,index)=>{
      const row=body.insertRow();
      for (const value of values) row.insertCell().textContent=value || '—';
      const actions=row.insertCell();
      function action(text,run) {
        const button=document.createElement('button');
        button.type='button';
        button.textContent=text;
        button.disabled=editing!==-1;
        button.onclick=run;
        actions.append(button);
      }
      action('Изменить',()=>{
        if (hasDraft()) return warnDraft();
        editing=index;
        inputs.forEach((input,i)=>input.value=values[i]);
        render();
        form.elements.name.focus();
      });
      action('Удалить',()=>{
        rows.splice(index,1);
        render();
      });
    });
    create.disabled=editing!==-1;
    const label=editing===-1?'Добавить позицию':'Сохранить изменения';
    form.querySelector('[data-entry-action]').textContent=label;
    form.querySelector('[type=submit]').setAttribute('aria-label',label);
    form.querySelector('[type=submit]').title=label;
    form.querySelector('[data-cancel-edit]').hidden=editing===-1;
    const workbook=parties().elements.workbook;
    workbook.disabled=!!rows.length;
    workbook.dispatchEvent(new Event('change'));
  }
  function hasDraft() {
    return inputs.some(input=>input.value.trim()!==input.defaultValue);
  }
  function warnDraft() {
    errors.textContent='Сначала добавьте или сохраните позицию кнопкой «+».';
    form.elements.name.focus();
  }
  function reset() {
    editing=-1;
    form.reset();
    qty.setCustomValidity('');
    render();
  }
  form.querySelector('[data-cancel-edit]').onclick=reset;
  qty.oninput=()=>qty.setCustomValidity('');
  form.onsubmit=event=>{
    event.preventDefault();
    if (saving) return;
    if (parties().elements.workbook.files.length) {
      errors.textContent='Для ручного ввода сначала уберите выбранный файл.';
      return;
    }
    const value=qty.value.trim();
    if (!/^\d{1,8}([.,]\d{1,2})?$/.test(value) || Number(value.replace(',','.'))<=0) {
      qty.setCustomValidity('Введите положительное количество, до двух знаков после запятой.');
      qty.reportValidity();
      return;
    }
    const values=inputs.map(input=>input.value.trim());
    if (editing===-1) rows.push(values);
    else rows[editing]=values;
    reset();
    form.elements.name.focus({preventScroll:true});
  };
  create.onclick=async()=>{
    if (saving || !rows.length || editing!==-1) return;
    if (hasDraft()) return warnDraft();
    const source=parties();
    const data=new FormData();
    for (const key of ['customerId','contractId','orderDate']) data.set(key,source.elements[key].value);
    data.set('manualRows',JSON.stringify(rows));
    saving=true;
    errors.replaceChildren();
    const controls=[...section.querySelectorAll('button,input'),source.querySelector('[data-back]')];
    controls.forEach(el=>el.disabled=true);
    try {
      const res=await fetch('/ui/lines/paste',{method:'POST',headers:{'HX-Request':'true'},body:data});
      const next=res.headers.get('HX-Redirect');
      if (res.ok && next) return location.assign(next);
      if (res.status===400) {
        const html=new DOMParser().parseFromString(await res.text(),'text/html');
        errors.textContent=html.body.textContent;
      } else errors.textContent='Не удалось создать заказ. Проверьте доступ и список заказов.';
    } catch {
      errors.textContent='Нет ответа сервера. Проверьте список заказов перед повторной отправкой.';
    }
    saving=false;
    controls.forEach(el=>el.disabled=false);
  };
})();
