document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!form.matches('.oa form[data-post]'))return;
  event.preventDefault();
  const button=form.querySelector('button');
  if(button.disabled)return;
  const data={...JSON.parse(form.dataset.body),...Object.fromEntries(new FormData(form))};
  const url=new URL(form.dataset.post,location.origin);
  if(data.kind==='client')data.warehouseConfirmed=data.warehouseConfirmed==='true';
  if(data.due)data.due+=':00+03:00';
  if(data.zoneId){url.searchParams.set('zoneId',data.zoneId);delete data.zoneId;}
  if(/\/(ship|post|accept|supplier|reverse|cancel|transition|release)$/.test(url.pathname) && !confirm(button.textContent.trim()+'?'))return;
  button.disabled=true;
  try {
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data)});
    const result=await response.json();
    if(!response.ok)throw Error(result.message||'Обновите документ и проверьте данные.');
    location.reload();
  } catch(e){form.querySelector('output').textContent=e.message;button.disabled=false;}
});
