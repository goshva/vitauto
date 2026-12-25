function setupCustomerDetails(form) {
  const box=form.querySelector('.customer-sections');
  if(!box || box.dataset.ready) return;
  box.dataset.ready='true';
  const hidden=form.elements.customerDetails;
  const groups=['contacts','contracts'];
  const rows=key=>box.querySelector('[data-rows="'+key+'"]');
  function sync() {
    const data={};
    for(const key of groups) {
      data[key]=[];
      for(const row of rows(key).children) {
        const item={};
        if(row.dataset.id) {
          item.id=row.dataset.id;
          item.version=Number(row.dataset.version);
        }
        for(const input of row.querySelectorAll('[data-key]'))
          item[input.dataset.key]=input.type==='checkbox'?input.checked:input.value.trim();
        if(key==='contacts') {
          const used=!!(item.position || item.fio);
          for(const input of row.querySelectorAll('[data-key]')) input.required=used;
          if(!used) continue;
        } else {
          row.querySelector('[data-key=valid_until]').min=item.contract_date;
        }
        data[key].push(item);
      }
    }
    hidden.value=JSON.stringify(data);
  }
  function append(key,item={}) {
    const row=box.querySelector('#'+key).content.firstElementChild.cloneNode(true);
    rows(key).append(row);
    for(const input of row.querySelectorAll('[data-key]')) {
      const value=item[input.dataset.key];
      if(value===undefined) continue;
      if(input.type==='checkbox') input.checked=value;
      else input.value=value;
    }
    const remove=row.querySelector('[data-remove]');
    if(item.id) {
      row.dataset.id=item.id;
      row.dataset.version=item.version;
      remove.remove();
    } else remove.onclick=()=>{
      row.remove();
      sync();
      form.dispatchEvent(new Event('input'));
    };
    return row;
  }
  const initial=JSON.parse(hidden.value);
  function reset(){
    for(const key of groups) {
      rows(key).replaceChildren();
      initial[key].forEach(item=>append(key,item));
    }
    if(!initial.contacts.length) append('contacts');
    sync();
    form.dispatchEvent(new Event('input'));
  }
  for(const button of box.querySelectorAll('[data-append]')) button.onclick=()=>{
    const row=append(button.dataset.append);
    sync();
    form.dispatchEvent(new Event('input'));
    row.querySelector('[data-key]').focus();
  };
  box.addEventListener('input',sync);
  box.addEventListener('change',sync);
  form.addEventListener('reset',()=>queueMicrotask(reset));
  reset();
}
function setupCustomerForms() {
  document.querySelectorAll('.customer-sections').forEach(section=>setupCustomerDetails(section.closest('form')));
}
setupCustomerForms();
document.addEventListener('htmx:afterSwap',setupCustomerForms);
