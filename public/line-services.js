// Несколько услуг относятся к одной детали. Сохраняем весь набор одним запросом.
function renderLineServices(card,send) {
  const {editable,items}=card.services;
  const form=document.createElement('form');
  form.className='line-services';
  const summary=document.createElement('div');
  summary.setAttribute('aria-live','polite');
  const chosen=new Set(items.filter(s=>s.selected).map(s=>s.id));
  const hours=n=>Number(n).toLocaleString('ru-RU')+' н·ч';
  const money=n=>Number(n).toLocaleString('ru-RU',{minimumFractionDigits:2})+' ₽';
  const render=()=>{
    summary.replaceChildren();
    const selected=items.filter(s=>chosen.has(s.id));
    if (!selected.length) summary.textContent='Без услуги';
    for (const s of selected) {
      const row=document.createElement('div');
      row.textContent=s.name+' · '+hours(s.hours);
      if (s.day) row.textContent+=' · В плане на '+s.day;
      else if (!s.active) row.textContent+=' · Отключена';
      else if (s.pending) row.textContent+=' · Требует планирования';
      if (s.price!=null) {
        const price=document.createElement('small');
        price.textContent='Цена '+money(s.price)+' · Себестоимость '+money(s.cost);
        row.append(price);
      }
      summary.append(row);
    }
    if (selected.length>1) {
      const sum=key=>selected.reduce((total,s)=>total+Math.round(Number(s[key])*100),0)/100;
      const total=document.createElement('strong');
      total.textContent='Всего '+hours(sum('hours'))+(selected[0].price!=null?
        ' · Цена '+money(sum('price'))+' · Себестоимость '+money(sum('cost')):'');
      summary.append(total);
    }
  };
  form.append(summary);
  render();
  if (!editable) return form;
  const picker=document.createElement('details');
  picker.innerHTML=`<summary>Выбрать услуги</summary>
    <input type="search" aria-label="Поиск услуг" placeholder="Поиск по названию" autocomplete="off">
    <div class="service-options"></div><small hidden>Нет совпадений</small>
    <button type="button">Снять все</button>`;
  const search=picker.querySelector('input');
  const options=picker.querySelector('.service-options');
  const button=document.createElement('button');
  button.className='primary';
  button.setAttribute('aria-label','Сохранить услуги');
  button.setAttribute('data-icon','link');
  button.innerHTML=`
    <svg class="action-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14l4-4M8 10l-3 3a4.25 4.25 0 0 0 6 6l3-3M10 8l3-3a4.25 4.25 0 0 1 6 6l-3 3"/></svg>
    <svg class="action-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 6a6 6 0 0 1-7 8l-7 7a3 3 0 0 1-4-4l7-7a6 6 0 0 1 8-7l-4 4 3 3z"/></svg>`;
  button.disabled=true;
  const changed=()=>{
    button.disabled=items.every(s=>chosen.has(s.id)===s.selected);
    form.toggleAttribute('data-changed',!button.disabled);
    render();
  };
  for (const s of items) {
    const label=document.createElement('label');
    const check=document.createElement('input');
    check.type='checkbox';
    check.value=s.id;
    check.checked=chosen.has(s.id);
    check.onchange=()=>{
      if (check.checked) chosen.add(s.id); else chosen.delete(s.id);
      if (!s.active) check.disabled=!check.checked;
      changed();
    };
    label.append(check,s.name+' · '+hours(s.hours)+(s.active?'':' · Отключена'));
    options.append(label);
  }
  search.oninput=()=>{
    const q=search.value.toLowerCase().trim();
    for (const label of options.children) label.hidden=!label.textContent.toLowerCase().includes(q);
    picker.querySelector('small').hidden=!!options.querySelector('label:not([hidden])');
  };
  picker.querySelector('button').onclick=()=>{
    chosen.clear();
    for (const input of options.querySelectorAll('input:checked')) {
      input.checked=false;
      input.onchange();
    }
  };
  form.append(picker,button);
  form.oninput=e=>e.stopPropagation();
  form.onsubmit=async e=>{
    e.preventDefault();
    e.stopPropagation();
    if (button.disabled) return;
    button.disabled=true;
    try { await send('/ui/lines/'+card.id+'/services',{version:card.version,serviceIds:[...chosen]}); }
    finally {button.disabled=false;}
  };
  return form;
}
