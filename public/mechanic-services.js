(()=>{
  const $=s=>document.querySelector(s);
  async function save(button,data) {
    const error=button.closest('form,section').querySelector('[role=alert]');
    button.disabled=true;
    error.textContent='';
    try {
      const response=await fetch('/mechanic-services',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data)});
      const result=await response.json();
      if (!response.ok || !result.ok) throw Error(result.message || 'Не удалось сохранить изменения.');
      location.reload();
    } catch(e) {error.textContent=e.message;button.disabled=false;}
  }
  const edit=$('#ms-edit');
  if (edit) {
    const modal=$('#ms-dialog'),f=edit.elements;
    const cost=()=>{
      const cents=v=>BigInt(Math.round(Number(v)*100));
      const valid=f.hours.value && f.rate.value && f.hours.validity.valid && f.rate.validity.valid && Number(f.rate.value)<1e10;
      const total=valid?(cents(f.hours.value)*cents(f.rate.value)+50n)/100n:0n;
      edit.querySelector('output').value=valid?(total/100n).toLocaleString('ru-RU')+','+String(total%100n).padStart(2,'0')+' ₽':'—';
    };
    edit.oninput=cost;
    function open(button) {
      edit.reset();
      edit.querySelector('[role=alert]').textContent='';
      edit.querySelector('h2').textContent=button?'Изменить услугу':'Новая услуга';
      const d=button?.dataset;
      if (button) {
        f.namedItem('name').value=button.closest('tr').cells[0].textContent;
        for (const key of ['price','hours','rate']) f[key].value=d[key];
        f.active.checked=d.active==='true';
      }
      cost();
      edit.onsubmit=e=>{
        e.preventDefault();
        save(e.submitter,{action:'save',id:d?.edit,version:d?Number(d.version):undefined,
          name:f.namedItem('name').value,price:f.price.value,rate:f.rate.value,hours:f.hours.value,active:f.active.checked});
      };
      modal.showModal();
    }
    $('#ms-close').onclick=()=>modal.close();
    $('#ms-new').onclick=()=>open();
    for(const button of document.querySelectorAll('[data-edit]')) button.onclick=()=>open(button);
    $('#ms-filter').oninput=e=>{
      const q=e.target.value.trim().toLowerCase();
      for(const row of $('#ms-rows').rows) row.hidden=!row.cells[0].textContent.toLowerCase().includes(q);
      $('#ms-empty').hidden=!!$('#ms-rows tr:not([hidden])');
    };
  }
  for (const form of document.querySelectorAll('.ms-queue form')) form.onsubmit=e=>{
    e.preventDefault();
    const {line,service,version}=form.dataset;
    save(e.submitter,{action:'plan',service,line,version:Number(version),date:form.elements.date.value});
  };
  const plan=$('#ms-plan');
  if(plan) {
    const f=plan.elements,select=f.service,options=[...select.options].slice(1);
    const update=()=>{
      const hours=select.selectedOptions[0]?.dataset.hours;
      plan.querySelector('output').value=hours?'Нормо-часы · '+Number(hours).toLocaleString('ru-RU'):'';
    };
    select.onchange=update;
    $('#ms-find').oninput=e=>{
      const q=e.target.value.toLowerCase().trim();
      const matches=options.filter(o=>o.textContent.toLowerCase().includes(q));
      select.replaceChildren(new Option(matches.length?'Выберите услугу':'Нет совпадений',''),...matches);
      select.selectedIndex=matches.length===1?1:0;
      update();
    };
    plan.onsubmit=e=>{
      e.preventDefault();
      save(e.submitter,{action:'plan',service:select.value,version:Number(select.selectedOptions[0].dataset.version),
        line:f.line.value,date:f.date.value});
    };
  }
  for(const button of document.querySelectorAll('[data-cancel]')) button.onclick=()=>{
    if(confirm('Снять работу с плана? Деталь останется в заказе.')) save(button,{action:'cancel',id:button.dataset.cancel});
  };
})();
