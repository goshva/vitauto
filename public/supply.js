function supplyMessage(text) {
  const target = document.querySelector('.supply-feedback');
  if (target) target.textContent = text;
}
async function sendSupply(path, body) {
  const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result = await response.json();
  if (!response.ok) throw Error(result.message || 'Не удалось выполнить действие.');
  return result;
}
document.addEventListener('change', async event => {
  const box = event.target;
  if (!box.matches('.supply-select')) return;
  box.disabled = true;
  try {
    const response = await fetch('/ui/supply/'+box.dataset.id+'/select',{method:'POST',body:new URLSearchParams({selected:String(box.checked)})});
    if (!response.ok) throw Error('Не удалось сохранить выбор.');
    if (new URLSearchParams(location.search).get('filter')?.split(',').includes('selected')) location.reload();
    else supplyMessage('Выбор сохранён.');
  } catch (error) { box.checked = !box.checked; supplyMessage(error.message); }
  finally { box.disabled = false; }
});
document.addEventListener('click', async event => {
  const btn = event.target.closest('.supply-action');
  if (!btn || btn.disabled) return;
  const {id,action,supplier,offer} = btn.dataset;
  btn.disabled = true;
  try {
    if (action === 'buy') {
      const vendor = supplier || btn.parentElement.querySelector('.supply-vendor')?.value;
      if (!vendor) throw Error('Выберите поставщика.');
      const organizationId=btn.parentElement.querySelector('[name="organizationId"]')?.value;
      if (!organizationId) throw Error('Выберите организацию.');
      const order = {lineId:id,supplierId:vendor,offerId:offer,organizationId};
      if (offer) order.offerTerms={price:btn.dataset.price,days:btn.dataset.days===''?null:Number(btn.dataset.days)};
      if (btn.dataset.days) {
        const date = new Date();
        date.setDate(date.getDate()+Number(btn.dataset.days));
        order.receiptDate = [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
      }
      await sendSupply('/supplier-orders',order);
    } else if (action === 'reserve') await sendSupply('/supply/available',{lineId:id,zoneId:btn.dataset.zone,version:Number(btn.dataset.version)||undefined});
    else await sendSupply('/lines/transition',{lineId:id,to:action});
    location.reload();
  } catch (error) { supplyMessage(error.message); btn.disabled = false; }
});

document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!form.matches('.supply-match'))return;
  event.preventDefault();
  const button=form.querySelector('button');
  if(button.disabled||!confirm('Сопоставить строку с выбранной деталью?'))return;
  button.disabled=true;
  try{
    await sendSupply('/ui/lines/'+form.dataset.id+'/catalog',{
      version:Number(form.dataset.version),previousId:form.dataset.previous||undefined,
      nomenclatureId:form.elements.nomenclatureId.value,confirmed:true
    });
    location.reload();
  }catch(error){form.querySelector('output').textContent=error.message;button.disabled=false;}
});
