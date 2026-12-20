function setupOrderParties(box) {
  if (!box || box.dataset.ready) return;
  box.dataset.ready = 'true';
  const search = box.querySelector('input[type=search]');
  const customer = box.querySelector('[name=customerId]');
  const contract = box.querySelector('[name=contractId]');
  const hint = box.querySelector('[role=status]');
  const all = Array.from(customer.options).slice(1);
  const normalize = value => value.trim().toLowerCase().replaceAll('ё', 'е');
  function showSelection() {
    hint.textContent = contract.value
      ? 'Для всех строк — ' + customer.selectedOptions[0].text + ' · ' + contract.selectedOptions[0].text
      : 'Выберите договор для всех строк заказа.';
  }
  contract.addEventListener('change', showSelection);
  function selectCustomer() {
    const data = customer.selectedOptions[0]?.dataset.contracts;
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
    else if (missing) {
      hint.replaceChildren(document.createTextNode('У заказчика нет действующего договора. Выберите другого заказчика или '));
      const link = document.createElement('a');
      link.href = '/directories?kind=contracts';
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'добавьте договор в справочник';
      hint.append(link, document.createTextNode('.'));
    } else hint.textContent = 'Заказчик и договор будут указаны в заказе и каждой детали.';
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
