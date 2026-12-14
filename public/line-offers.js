(() => {
  const dialog = document.querySelector('#offer-dialog');
  if (!dialog) return;
  const form = dialog.querySelector('form');
  const {search,supplierId,price,days} = form.elements;
  const submit = form.querySelector('[type=submit]');
  const alert = form.querySelector('[role=alert]');
  let suppliers = [], request, saving = false;

  function filter() {
    const query = search.value.trim().toLowerCase();
    const choices = suppliers.filter(s => s.label.toLowerCase().includes(query));
    const selected = supplierId.value;
    supplierId.replaceChildren(new Option(choices.length ? 'Выберите поставщика' : 'Нет совпадений',''));
    for (const s of choices) supplierId.add(new Option(s.label,s.id));
    if (choices.some(s=>s.id===selected)) supplierId.value=selected;
    else if (choices.length===1 && query) supplierId.value=choices[0].id;
  }
  search.oninput=filter;
  dialog.querySelectorAll('[data-dismiss]').forEach(button=>button.onclick=()=>{if (!saving) dialog.close();});
  dialog.oncancel=e=>{if (saving) e.preventDefault();};
  dialog.onclose=()=>request?.abort();

  document.addEventListener('click',async event=>{
    const trigger=event.target.closest('.offer-add');
    if (!trigger || dialog.open) return;
    const {id,version,part}=trigger.dataset;
    form.reset();
    suppliers=[];
    supplierId.replaceChildren(new Option('Загрузка…',''));
    form.querySelector('[data-part]').textContent=part;
    alert.textContent='';
    submit.disabled=true;
    const url='/ui/lines/'+encodeURIComponent(id)+'/offers';
    request=new AbortController();
    dialog.showModal();
    search.focus();
    try {
      const response=await fetch(url,{headers:{Accept:'application/json'},signal:request.signal,cache:'no-store'});
      if (!response.ok) throw Error();
      const data=await response.json();
      suppliers=data.suppliers.map(s=>({id:s.id,label:[s.name,s.inn].filter(Boolean).join(' · ')}));
      filter();
      if (!suppliers.length) {
        alert.textContent='В справочнике нет действующих поставщиков.';
        return;
      }
      submit.disabled=false;
    } catch (e) {
      if (e.name!=='AbortError') alert.textContent='Не удалось загрузить справочник поставщиков.';
      return;
    }
    form.onsubmit=async e=>{
      e.preventDefault();
      if (saving || submit.disabled) return;
      const amount=price.value.trim().replace(',','.');
      if (!/^\d{1,13}(\.\d{1,2})?$/.test(amount) || Number(amount)<=0) {
        alert.textContent='Укажите положительную цену с точностью до копеек.';
        price.focus();
        return;
      }
      saving=submit.disabled=true;
      alert.textContent='';
      try {
        const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},
          body:JSON.stringify({version:Number(version),supplierId:supplierId.value,price:amount,days:Number(days.value)})});
        const result=await response.json();
        if (!response.ok) throw Error(result.message || 'Не удалось сохранить предложение.');
        dialog.close();
        document.querySelector('#lines-filter').requestSubmit();
      } catch (error) {
        alert.textContent=error.message;
      } finally { saving=submit.disabled=false; }
    };
  });
})();
