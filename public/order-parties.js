function setupOrderParties(box) {
  if (!box || box.dataset.ready) return;
  box.dataset.ready = 'true';
  const search = box.querySelector('input[type=search]');
  const customer = box.querySelector('[name=customerId]');
  const contract = box.querySelector('[name=contractId]');
  const addContract = box.querySelector('[data-add-contract-link]');
  const hint = box.querySelector('[role=status]');
  const form = box.closest('form');
  const first = form.querySelector('[data-step="1"]');
  const second = form.querySelector('[data-step="2"]');
  const orderDate = form.elements.orderDate;
  const workbook = form.elements.workbook;
  const submit = second.querySelector('[type=submit]');
  let checking=false, sequence=0, chosenDate=orderDate.value, manualDate=false;
  orderDate.addEventListener('input',()=>{ manualDate=true; chosenDate=orderDate.value; });
  const result=document.createElement('p');
  result.setAttribute('role','status');
  second.querySelector('[data-selection]').after(result);
  function selection() {
    second.querySelector('[data-selection]').textContent =
      customer.selectedOptions[0].text + ' · ' + (contract.value ? contract.selectedOptions[0].text : 'Без договора') +
      ' · Дата заказа ' + orderDate.value.split('-').reverse().join('.');
  }
  function updateSubmit() {
    submit.disabled = checking || workbook.disabled || !workbook.validity.valid || form.classList.contains('htmx-request');
  }
  workbook.addEventListener('change', async () => {
    const current=++sequence;
    checking=false;
    result.textContent='';
    orderDate.value=chosenDate;
    selection();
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
      if (data.date && !manualDate) orderDate.value=data.date;
      selection();
      result.textContent=[data.format,data.heading || (data.number && '№ '+data.number),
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
  form.addEventListener('htmx:afterRequest', updateSubmit);
  function showUpload(upload) {
    first.hidden = upload;
    const manual = form.closest('.client-sheet')?.querySelector('.sheet-manual');
    if (manual) manual.hidden = !upload;
    second.hidden = !upload;
    workbook.disabled = !upload || !!manual?.querySelector('[data-manual-preview] tbody tr');
    updateSubmit();
    (upload ? second : first).querySelector('h3').focus();
  }
  first.querySelector('[data-next]').addEventListener('click', () => {
    if (!customer.reportValidity() || !orderDate.reportValidity()) return;
    selection();
    showUpload(true);
  });
  second.querySelector('[data-back]').addEventListener('click', () => showUpload(false));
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
  search.addEventListener('input', () => {
    const q = normalize(search.value);
    const matches = all.filter(item => normalize(item.text + ' ' + item.dataset.search).includes(q));
    customer.replaceChildren(new Option(matches.length ? 'Выберите заказчика' : 'Нет совпадений', ''), ...matches);
    customer.value = '';
    selectCustomer();
    hint.textContent = matches.length ? 'Найдено заказчиков · ' + matches.length + '. Выберите заказчика в списке.'
      : 'Заказчик не найден. Проверьте название или ИНН.';
  });
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      customer.focus();
    }
  });
  customer.addEventListener('change', selectCustomer);
  if (customer.value) selectCustomer();
}

setupOrderParties(document.querySelector('.order-parties'));
document.addEventListener('htmx:afterSwap', () => setupOrderParties(document.querySelector('.order-parties')));
