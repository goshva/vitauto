(() => {
  const form=document.querySelector('[data-testid=import-form]');
  if (!form) return;
  const section=form.closest('.sheet-manual');
  const preview=section.querySelector('[data-manual-preview]');
  const errors=section.querySelector('[data-manual-errors]');
  const body=preview.querySelector('tbody');
  const inputs=['urgency','vehiclePlate','territory','name','article','qty','unit']
    .map(name=>form.elements.namedItem(name));
  const qty=form.elements.qty;
  const rows=[];
  let editing=-1;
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
    const label=editing===-1?'Добавить позицию':'Сохранить изменения';
    form.querySelector('[data-entry-action]').textContent=label;
    form.querySelector('[type=submit]').setAttribute('aria-label',label);
    form.querySelector('[type=submit]').title=label;
    form.querySelector('[data-cancel-edit]').hidden=editing===-1;
    sync();
  }
  function sync() {
    parties().dispatchEvent(new CustomEvent('manual-change',{
      detail:{rows,pending:editing!==-1 || hasDraft()}
    }));
  }
  form.addEventListener('input',sync);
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
  render();
})();
