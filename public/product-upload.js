(() => {
  const form=document.querySelector('#product-upload');
  const report=document.querySelector('#product-report');
  let busy=false;
  form.onchange=()=>report.replaceChildren();
  form.onsubmit=async event=>{
    event.preventDefault();
    if (busy) return;
    busy=true;
    const data=new FormData(form);
    const apply=event.submitter?.name==='apply';
    if(apply) data.set('apply',event.submitter.value);
    for(const input of form.elements) input.disabled=true;
    report.textContent=apply?'Сохраняем позиции…':'Проверяем файл…';
    try {
      const response=await fetch(form.action,{method:'POST',body:data});
      if(response.redirected || response.status>=500) throw Error();
      const text=await response.text();
      if(response.ok) {
        report.innerHTML=text;
        if(apply) form.reset();
      } else report.textContent=text;
    } catch {report.textContent='Не удалось получить результат. Проверьте справочник перед повторной загрузкой.';}
    finally {
      busy=false;
      for(const input of form.elements) input.disabled=false;
    }
  };
})();
