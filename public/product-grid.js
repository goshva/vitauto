(() => {
  const panel=document.querySelector('.part-list');
  const menus=panel.querySelectorAll('details');
  const form=panel.querySelector('form[role=search]');
  const inputs=[form.elements.q,form.elements.article];
  const sheet=panel.querySelector('.part-sheet');
  const count=sheet.querySelector('.part-heading strong');
  let applied=inputs.map(input=>input.value.trim()),timer,controller;
  function search(event){
    clearTimeout(timer);
    controller?.abort();
    sheet.removeAttribute('aria-busy');
    const texts=inputs.map(input=>input.value.trim());
    form.querySelector('a').hidden=!texts.some(Boolean);
    if(event.isComposing) return;
    const values=texts.map((text,i)=>text.length>=3 || text===applied[i] ? text : '');
    if(values.every((value,i)=>value===applied[i])) return;
    timer=setTimeout(async()=>{
      const {signal}=controller=new AbortController();
      const url=new URL('/directories',location.origin);
      url.searchParams.set('kind','nomenclature');
      url.searchParams.set('show',form.elements.show.value);
      values.forEach((value,i)=>{if(value) url.searchParams.set(inputs[i].name,value);});
      sheet.setAttribute('aria-busy','true');
      try {
        const response=await fetch(url,{signal,headers:{'X-Product-Grid':'1'}});
        if(!response.ok || response.redirected) throw Error();
        const doc=new DOMParser().parseFromString(await response.text(),'text/html');
        const next=doc.querySelector('.part-sheet');
        if(signal.aborted) return;
        if(!next) throw Error();
        count.textContent=next.querySelector('.part-heading strong').textContent;
        const heading=sheet.querySelector('.part-heading');
        sheet.replaceChildren(heading,...Array.from(next.children).slice(1));
        panel.querySelector('.part-bar > nav').replaceWith(doc.querySelector('.part-bar > nav'));
        panel.querySelector(':scope > [role=status]')?.remove();
        history.replaceState(history.state,'',url);
        applied=values;
      }catch{
        if(!signal.aborted) count.textContent='Ошибка поиска. Нажмите Enter для повтора.';
      }finally{
        if(!signal.aborted) sheet.removeAttribute('aria-busy');
      }
    },texts.some(Boolean)?250:0);
  }
  form.addEventListener('input',search);
  form.addEventListener('compositionend',search);
  form.addEventListener('submit',()=>{clearTimeout(timer);controller?.abort();});
  document.addEventListener('click',e=>{
    for(const menu of menus) if(!menu.contains(e.target)) menu.open=false;
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape') for(const menu of menus) if(menu.open){
      menu.open=false;
      menu.querySelector('summary').focus();
    }
  });
  for(const field of panel.querySelectorAll('.part-columns input')){
    const key='vitauto.productGrid.v2.'+field.dataset.group;
    try {
      const value=localStorage.getItem(key);
      if(value!==null) field.checked=value==='true';
    } catch {}
    field.onchange=()=>{try{localStorage.setItem(key,String(field.checked));}catch{}};
  }
})();
