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
  const workbook = form.elements.workbook;
  const submit = second.querySelector('[type=submit]');
  function updateSubmit() {
    submit.disabled = workbook.disabled || !workbook.validity.valid || form.classList.contains('htmx-request');
  }
  workbook.addEventListener('change', () => {
    const file = workbook.files[0];
    let error = '';
    if (file && !/\.(xlsx?|csv)$/i.test(file.name)) error = 'Выберите файл Excel (.xlsx, .xls) или CSV.';
    else if (file && !file.size) error = 'Файл пуст.';
    else if (file && file.size > 5 * 1024 * 1024) error = 'Размер файла превышает 5 МБ.';
    workbook.setCustomValidity(error);
    form.querySelector('#import-errors').textContent = error;
    updateSubmit();
  });
  form.addEventListener('htmx:afterRequest', updateSubmit);
  function showUpload(upload) {
    first.hidden = upload;
    second.hidden = !upload;
    workbook.disabled = !upload;
    updateSubmit();
    (upload ? second : first).querySelector('h3').focus();
  }
  first.querySelector('[data-next]').addEventListener('click', () => {
    if (!customer.reportValidity() || contract.disabled || !contract.reportValidity()) return;
    second.querySelector('[data-selection]').textContent =
      customer.selectedOptions[0].text + ' · ' + contract.selectedOptions[0].text;
    showUpload(true);
  });
  second.querySelector('[data-back]').addEventListener('click', () => showUpload(false));
  const all = Array.from(customer.options).slice(1);
  const normalize = value => value.trim().toLowerCase().replaceAll('ё', 'е');
  function showSelection() {
    hint.textContent = contract.value
      ? 'Для всех строк — ' + customer.selectedOptions[0].text + ' · ' + contract.selectedOptions[0].text
      : 'Выберите договор для всех строк заказа.';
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
    const prompt = missing ? 'Нет действующих договоров'
      : !customer.value ? 'Сначала выберите заказчика' : 'Выберите договор';
    contract.replaceChildren(new Option(prompt, ''),
      ...items.map(item => new Option(item.title, item.id)));
    contract.disabled = !items.length;
    if (items.length === 1) contract.value = items[0].id;
    const message = 'У заказчика нет действующего договора. Выберите другого заказчика или добавьте договор в справочник.';
    customer.setCustomValidity(missing ? message : '');
    if (items.length) showSelection();
    else if (missing) hint.textContent = message;
    else hint.textContent = 'Заказчик и договор будут указаны в заказе и каждой детали.';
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
