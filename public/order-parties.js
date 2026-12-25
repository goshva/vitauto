function setupOrderParties(box) {
  if (!box || box.dataset.ready) return;
  box.dataset.ready = 'true';
  const search = box.querySelector('input[type=search]');
  const customer = box.querySelector('[name=customerId]');
  const contract = box.querySelector('[name=contractId]');
  const addContract = box.querySelector('[data-add-contract-link]');
  const hint = box.querySelector('[role=status]');
  const form = box.closest('form');
  const orderDate = form.elements.orderDate;
  const clientNumber=form.elements.clientOrderNumber;
  const numberPlaceholder=clientNumber.placeholder;
  const effectiveNumber=item=>clientNumber.value.trim() || item.clientNumber || '—';
  const workbook = form.elements.workbook;
  const submit = form.querySelector('[type=submit]');
  const clear=form.querySelector('[data-clear-file]');
  const submitHint=form.querySelector('[data-submit-hint]');
  customer.addEventListener('invalid', event=>{
    if (!customer.hidden) return;
    event.preventDefault();
    search.focus();
  });
  const manual=form.closest('.client-sheet')?.querySelector('.sheet-manual');
  const createOrder=manual?.querySelector('[data-testid=manual-create]');
  const positions=form.elements.manualRows;
  let draft=false;
  let checking=false, sequence=0, chosenDate=orderDate.value, manualDate=false;
  orderDate.addEventListener('input',()=>{ manualDate=true; chosenDate=orderDate.value; });
  const result=form.querySelector('[data-file-result]');
  const preview=form.querySelector('[data-file-preview]');
  const confirmFile=preview.querySelector('[data-confirm-file]');
  const pages=preview.querySelector('[data-preview-pages]');
  const previous=pages.querySelector('[data-prev-page]');
  const next=pages.querySelector('[data-next-page]');
  const tbody=preview.querySelector('tbody');
  const pageSize=50;
  let items=[],offset=0,categories=[],defaultId=null;
  const changes=form.elements.previewEdits;
  const edits=new Map();
  const issue=preview.querySelector('[data-preview-error]');
  const fields=['categoryId','name','article','quantity','unit','plate','base','urgencyText','comment'];
  function validatePage() {
    const bad=tbody.querySelector(':invalid');
    issue.textContent=bad ? bad.getAttribute('aria-label')+' · '+bad.validationMessage : '';
    confirmFile.disabled=preview.hidden || !!bad;
    return !bad;
  }
  function cellEditor(item,key,index) {
    const control=document.createElement(key==='categoryId'?'select':key==='comment'?'textarea':'input');
    control.dataset.field=key;
    control.setAttribute('aria-label',preview.querySelectorAll('th')[index+1].textContent+' · строка '+item.line);
    if (key==='categoryId') {
      if (!defaultId) control.add(new Option('Выберите вид услуги',''));
      for (const type of categories) control.add(new Option(type.name,type.id));
      control.required=true;
    }
    if (key==='quantity') control.inputMode='decimal';
    if (key==='comment') control.rows=1;
    const value=edits.get(item.line)?.[key] ?? (key==='categoryId' ? defaultId : item[key]);
    control.value=key==='quantity' ? value.replace('.',',') : value ?? '';
    control.oninput=()=>{
      const v=control.value.trim();
      if (key==='name') control.setCustomValidity(v?'':'Укажите наименование.');
      if (key==='quantity') control.setCustomValidity(/^\d{1,8}([.,]\d{1,2})?$/.test(v) && Number(v.replace(',','.'))>0
        ? '' : 'Введите положительное количество, до двух знаков после запятой.');
      const patch=edits.get(item.line) || {line:item.line};
      patch[key]=control.value;
      edits.set(item.line,patch);
      validatePage();
      resetConfirmation();
    };
    return control;
  }
  function showPage(start) {
    offset=start;
    tbody.replaceChildren();
    for (const item of items.slice(start,start+pageSize)) {
      const row=tbody.insertRow();
      row.insertCell().textContent=item.line;
      fields.forEach((key,index)=>row.insertCell().append(cellEditor(item,key,index)));
      row.insertCell().textContent=effectiveNumber(item);
    }
    validatePage();
    preview.querySelector('.sheet-scroll').scrollTo(0,0);
    pages.hidden=items.length<=pageSize;
    previous.disabled=!start;
    next.disabled=start+pageSize>=items.length;
    pages.querySelector('span').textContent=(start+1)+'–'+Math.min(start+pageSize,items.length)+' из '+items.length;
  }
  function navigate(start) {
    if (!validatePage()) return tbody.querySelector(':invalid').reportValidity();
    showPage(start);
  }
  previous.onclick=()=>navigate(offset-pageSize);
  next.onclick=()=>navigate(offset+pageSize);
  function resetConfirmation() {
    confirmFile.checked=false;
    updateSubmit();
  }
  clientNumber.addEventListener('input',()=>{
    for (const row of tbody.rows) {
      row.lastElementChild.textContent=effectiveNumber(items[offset+row.sectionRowIndex]);
    }
    resetConfirmation();
  });
  for (const field of [customer,contract,search,orderDate]) field.addEventListener('input',resetConfirmation);
  function updateSubmit() {
    const file=!!workbook.files.length;
    const busy=checking || form.classList.contains('htmx-request');
    const ready=!busy && customer.validity.valid && orderDate.validity.valid && !draft;
    clear.hidden=!file;
    workbook.disabled=!positions.disabled || draft;
    submit.disabled=busy || workbook.disabled || !file || !workbook.validity.valid || preview.hidden || confirmFile.disabled || !confirmFile.checked;
    submitHint.textContent = !file || preview.hidden || !confirmFile.checked ? ''
      : !customer.validity.valid ? 'Выберите заказчика или добавьте нового.'
      : !orderDate.validity.valid ? 'Укажите дату заказа.' : '';
    if (createOrder) createOrder.disabled=!ready || positions.disabled || file;
    manual?.querySelectorAll('input,button:not([data-testid=manual-create])').forEach(el=>{
      if (file || busy) {
        if (!el.disabled) {el.dataset.locked=''; el.disabled=true;}
      } else if (el.hasAttribute('data-locked')) {
        el.disabled=false;
        delete el.dataset.locked;
      }
    });
    return !submit.disabled || (createOrder && !createOrder.disabled);
  }
  form.addEventListener('manual-change',event=>{
    const {rows,pending}=event.detail;
    draft=pending;
    positions.disabled=!rows.length;
    positions.value=rows.length ? JSON.stringify(rows) : '';
    updateSubmit();
  });
  form.addEventListener('input',updateSubmit);
  form.addEventListener('change',updateSubmit);
  form.addEventListener('submit',event=>{
    if (!updateSubmit() || !form.reportValidity()) {event.preventDefault(); event.stopImmediatePropagation();return;}
    if (!preview.hidden) changes.value=JSON.stringify({defaultId,edits:[...edits.values()]});
  },true);
  clear.onclick=()=>{workbook.value=''; workbook.dispatchEvent(new Event('change'));};
  workbook.addEventListener('change', async () => {
    const current=++sequence;
    preview.hidden=true;
    items=[];
    edits.clear();
    changes.disabled=true;
    changes.value="";
    tbody.replaceChildren();
    confirmFile.checked=false;
    confirmFile.disabled=true;
    checking=false;
    result.textContent='';
    clientNumber.placeholder=numberPlaceholder;
    orderDate.value=chosenDate;
    const file = workbook.files[0];
    let error = '';
    if (file && !/\.(xlsx?|csv)$/i.test(file.name)) error = 'Выберите файл Excel (.xlsx, .xls) или CSV.';
    else if (file && !file.size) error = 'Файл пуст.';
    else if (file && file.size > 5 * 1024 * 1024) error = 'Размер файла превышает 5 МБ.';
    workbook.setCustomValidity(error);
    form.querySelector('#import-errors').textContent = error;
    if (!file || error || workbook.disabled) return updateSubmit();
    checking=true;
    updateSubmit();
    result.textContent='Проверяем заявку…';
    const body=new FormData();
    body.set('workbook',file);
    try {
      const response=await fetch('/ui/lines/inspect-order',{method:'POST',body});
      const data=await response.json();
      if (current!==sequence) return;
      if (!response.ok || data.errors.length) throw new Error(data.message || data.errors.slice(0,3).join(' '));
      if (!data.rows?.length) throw new Error('В файле нет позиций для создания заказа.');
      items=data.rows;
      categories=data.categories;
      defaultId=categories.find(type=>type.code==='2')?.id ?? null;
      preview.hidden=false;
      changes.disabled=false;
      showPage(0);
      if (data.date && !manualDate) orderDate.value=data.date;
      if (data.number) clientNumber.placeholder='Из файла · '+data.number;
      result.textContent=[data.format,data.heading ? 'Заголовок файла · '+data.heading : (data.number && '№ в файле '+data.number),
        'Позиций '+data.count,data.date && 'Дата в файле '+data.date.split('-').reverse().join('.')].filter(Boolean).join(' · ');
    } catch (e) {
      if (current!==sequence) return;
      result.textContent='';
      workbook.setCustomValidity(e.message);
      form.querySelector('#import-errors').textContent=e.message;
    } finally {
      if (current===sequence) {checking=false; updateSubmit();}
    }
  });
  form.addEventListener('htmx:beforeSend', updateSubmit);
  form.addEventListener('htmx:afterRequest', updateSubmit);
  const all = Array.from(customer.options).slice(1);
  const normalize = value => value.trim().toLowerCase().replaceAll('ё', 'е');
  function showSelection() {
    hint.textContent = contract.value
      ? 'Для всех строк — ' + customer.selectedOptions[0].text + ' · ' + contract.selectedOptions[0].text
      : 'Можно продолжить без договора.';
  }
  contract.addEventListener('change', showSelection);
  // TODO(АРМ): После сохранения договора обновить список и выбрать новый договор, только если заказчик не сменился.
  function selectCustomer() {
    updateSubmit();
    const option = customer.selectedOptions[0];
    const data = option?.dataset.contracts;
    addContract.hidden = !option?.dataset.addContract;
    if (addContract.hidden) addContract.removeAttribute('href');
    else addContract.href = option.dataset.addContract;
    const items = data ? JSON.parse(data) : [];
    const missing = customer.value && !items.length;
    const prompt = customer.value ? 'Без договора' : 'Сначала выберите заказчика';
    contract.replaceChildren(new Option(prompt, ''),
      ...items.map(item => new Option(item.title, item.id)));
    contract.disabled = !items.length;
    const message = 'У заказчика нет действующего договора. Можно продолжить без договора или добавить его в справочник.';
    if (items.length) showSelection();
    else if (missing) hint.textContent = message;
    else hint.textContent = 'Заказчик, дата и выбранный договор применяются ко всем позициям.';
  }
  const create=box.querySelector('[data-new-customer]');
  const dialog=form.parentElement.querySelector('#directory-add');
  const editor=dialog.querySelector('form');
  const alert=document.createElement('p');
  alert.setAttribute('role','alert');
  editor.querySelector('footer').before(alert);
  create.addEventListener('click',event=>{
    event.preventDefault();
    editor.reset();
    alert.textContent='';
    const query=search.value.trim();
    const inn=/^\d+$/.test(query);
    editor.elements.namedItem(inn?'inn':'name').value=query;
    editor.dispatchEvent(new Event('input'));
    dialog.showModal();
    editor.elements.namedItem('name').focus();
  });
  editor.addEventListener('submit',async event=>{
    event.preventDefault();
    if (editor.dataset.saving) return;
    const save=editor.querySelector('[type=submit]');
    editor.dataset.saving='true';
    save.disabled=true;
    alert.textContent='';
    try {
      const response=await fetch(editor.action,{method:'POST',headers:{Accept:'application/json'},body:new FormData(editor)});
      const item=await response.json();
      if (!response.ok || !item.id) throw new Error(item.message || 'Не удалось сохранить заказчика.');
      const option=new Option(item.name+(item.inn?' · ИНН '+item.inn:item.code?' · '+item.code:''),item.id);
      option.dataset.contracts=JSON.stringify(item.contracts || []);
      option.dataset.search=item.full_name || '';
      option.dataset.addContract='/directories?kind=contracts&party='+encodeURIComponent(item.id);
      all.push(option);
      if (!dialog.open) return;
      search.value=item.name;
      search.dispatchEvent(new Event('input'));
      customer.value=item.id;
      selectCustomer();
      dialog.close();
      customer.focus();
    } catch (error) {
      alert.textContent=error.message;
    } finally {
      delete editor.dataset.saving;
      editor.dispatchEvent(new Event('input'));
    }
  });
  search.addEventListener('input', () => {
    const q = normalize(search.value);
    const matches = all.filter(item => normalize(item.text + ' ' + item.dataset.search).includes(q));
    create.hidden=!q || matches.length>0;
    customer.hidden=!create.hidden;
    customer.replaceChildren(new Option('Выберите заказчика', ''), ...matches);
    customer.value = '';
    selectCustomer();
    hint.textContent = matches.length ? 'Найдено заказчиков · ' + matches.length + '. Выберите заказчика в списке.'
      : 'Заказчик не найден. Проверьте название или ИНН.';
  });
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (create.hidden) customer.focus();
      else create.click();
    }
  });
  customer.addEventListener('change', selectCustomer);
  selectCustomer();
}

setupOrderParties(document.querySelector('.order-parties'));
document.addEventListener('htmx:afterSwap', () => setupOrderParties(document.querySelector('.order-parties')));
