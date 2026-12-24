function renderLineCatalog(panel, card, send) {
  const part = card.catalog;
  const box = document.createElement('section');
  box.className = 'm2-catalog';
  panel.append(box);
  function add(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    box.append(el);
    return el;
  }
  const describe = (article, name) => [article,name].filter(Boolean).join(' · ');
  const original = describe(part.article,part.name) || 'Артикул и наименование не указаны';
  add('small','Заявка клиента');
  add('p',original);
  if (part.linked) {
    add('small','Привязано к строке');
    add('strong',describe(part.linkedArticle,part.linked));
    add('p','Количество · '+(part.quantity == null ? 'не заполнено' : Number(part.quantity).toLocaleString('ru-RU')));
    return;
  }
  const label = add('label','Поиск по справочнику');
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Артикул или наименование';
  input.maxLength = 200;
  input.autocomplete = 'off';
  input.value = (part.article || '').trim();
  label.append(input);
  const hint = add('small','');
  hint.setAttribute('role','status');
  const results = add('div','');
  results.className = 'm2-results';
  const actions = add('div','');
  actions.className = 'm2-catalog-actions';
  const nameSearch = document.createElement('button');
  nameSearch.type = 'button';
  nameSearch.hidden = true;
  nameSearch.textContent = 'Искать по названию заявки';
  actions.append(nameSearch);
  const addPart = document.createElement('a');
  addPart.href = '/directories?kind=nomenclature';
  addPart.target = '_blank';
  addPart.rel = 'noopener';
  addPart.textContent = 'Добавить позицию в номенклатуру';
  addPart.hidden = true;
  actions.append(addPart);
  const button = add('button','');
  button.type = 'button';
  button.dataset.goal = '';
  lineWarnings.label(button,'catalog.bind','Привязать номенклатуру');
  let chosen, timer, controller;
  // TODO(АРМ): При пустой выдаче или отказе от вариантов выделить создание позиции. После повторных поисков подсказать его и проверить дубли.
  function search(delay) {
    clearTimeout(timer);
    controller?.abort();
    chosen = null;
    button.disabled = true;
    results.replaceChildren();
    nameSearch.hidden = true;
    addPart.hidden = true;
    const q = input.value.trim();
    if (q.length < 3) {
      hint.textContent = 'Введите от трёх символов артикула или названия.';
      return;
    }
    hint.textContent = 'Поиск…';
    const {signal} = controller = new AbortController();
    timer = setTimeout(async () => {
      try {
        const res = await fetch('/ui/unidentified/parts?'+new URLSearchParams({q}),{signal});
        if (!res.ok) throw Error();
        const items = await res.json();
        if (signal.aborted || !box.isConnected) return;
        const exact = items.filter(p=>p.article?.trim().toLowerCase()===q.toLowerCase());
        const canSearchByName = !!part.name?.trim() && q.toLowerCase() !== part.name.trim().toLowerCase();
        hint.textContent = exact.length ? 'Точных совпадений по артикулу · '+exact.length
          : items.length ? 'Выберите подходящую позицию из списка.' : 'Совпадений нет. Попробуйте другое название или артикул.';
        nameSearch.hidden = exact.length > 0 || !canSearchByName;
        addPart.hidden = exact.length > 0;
        nameSearch.textContent = 'Искать по названию заявки: '+part.name;
        for (const item of items) {
          const option = document.createElement('label');
          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'm2-part';
          radio.value = item.id;
          radio.onchange = () => { chosen = item; button.disabled = false; };
          if (exact.length===1 && item===exact[0]) {
            radio.checked = true;
            chosen = item;
            button.disabled = false;
          }
          option.append(radio,describe(item.article,item.name));
          results.append(option);
        }
      } catch {
        if (!signal.aborted) hint.textContent = 'Не удалось загрузить справочник. Повторите поиск.';
      }
    },delay);
  }
  nameSearch.onclick = () => { input.value = part.name.trim(); search(0); };
  input.oninput = () => search(250);
  button.onclick = async () => {
    const selected = chosen;
    if (!selected || !await lineWarnings.ask(button,'Привязать номенклатуру?','Не привязана',
      describe(selected.article,selected.name),'Исходная заявка сохранится. Строка останется на M2 до завершения подбора.',card.number,
      {field:'Номенклатура',item:'Заявка клиента · '+original,action:'Привязать'})) return;
    if (!box.isConnected || selected!==chosen) return;
    button.disabled = true;
    try {
      await send('/ui/lines/'+card.id+'/catalog',{version:card.version,nomenclatureId:selected.id,confirmed:true});
    } finally { button.disabled = !chosen; }
  };
  search(0);
}
