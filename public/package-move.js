(() => {
  const form=document.querySelector('#package-move');
  const {product,mode,cell,kind,quantity}=form.elements;
  const output=form.querySelector('output');
  const button=form.querySelector('button');
  let busy=false;
  function show(e){
    const p=product.selectedOptions[0].dataset;
    if(e?.target===product) cell.value=p.cell||'';
    const pack=mode.value==='pack';
    quantity.min=quantity.step=pack?'1':'0.001';
    mode.options[0].textContent=p.unit||'Базовая';
    mode.options[1].textContent=p.factor?'Упаковка · '+Number(p.factor)+' '+p.unit:'Упаковка';
    const total=Number(quantity.value)*(pack?Number(p.factor):1);
    output.textContent=product.value && total>0 ? total.toLocaleString('ru-RU')+' '+p.unit:'';
    button.disabled=busy||!form.matches(':valid');
  }
  form.oninput=show;
  show();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy || !confirm(kind.selectedOptions[0].textContent+' · '+product.selectedOptions[0].textContent+' · '+output.textContent+' · '+cell.selectedOptions[0].textContent+'?')) return;
    busy=button.disabled=true;
    try{
      const response=await fetch('/stock/moves',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({nomenclatureId:product.value,quantity:quantity.value,packages:mode.value==='pack',
          kind:kind.value,cellId:cell.value,warehouseId:cell.selectedOptions[0].dataset.warehouse})});
      if(!response.ok) throw Error((await response.json()).message || 'Движение отклонено');
      location.reload();
    }catch(error){output.textContent=error.message; busy=button.disabled=false;}
  };
})();
