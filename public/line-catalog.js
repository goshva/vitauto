function renderLineCatalog(panel, card, send) {
  const part = card.catalog;
  const box = document.createElement('section');
  box.className = part.previousId ? 'm2-catalog' : 'm2-catalog m2-only';
  panel.append(box);
  function add(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    box.append(el);
    return el;
  }
  const describe = (article, name) => [article,name].filter(Boolean).join(' · ');
  const original = describe(part.article,part.name) || 'Артикул и наименование не указаны';
  if (part.linked) {
    add('small','Привязано к строке');
    add('strong',describe(part.linkedArticle,part.linked));
    add('p','Количество · '+(part.quantity == null ? 'не заполнено' : Number(part.quantity).toLocaleString('ru-RU')));
  }
  const label = add('label','Подбор номенклатуры');
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Артикул или наименование';
  input.maxLength = 200;
  input.autocomplete = 'off';
  input.value = (part.linkedArticle || part.article || '').trim();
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
  lineWarnings.label(button,'catalog.bind',part.previousId?'Переназначить':'Привязать номенклатуру');
  let chosen, timer, controller;
  // TODO(АРМ): При пустой выдаче или отказе от вариантов выделить создание позиции. После повторных поисков подсказать его и проверить дубли.
  function search(delay,anchor) {
    clearTimeout(timer);
    controller?.abort();
    chosen = null;
    button.disabled = true;
    results.replaceChildren();
    nameSearch.hidden = true;
    addPart.hidden = true;
    const q = input.value.trim();
    if (!anchor && !q) {
      hint.textContent = 'Введите артикул или название.';
      return;
    }
    hint.textContent = 'Поиск…';
    const {signal} = controller = new AbortController();
    timer = setTimeout(async () => {
      try {
        const res = await fetch('/ui/unidentified/parts?'+new URLSearchParams(anchor ? {part:anchor} : {q,catalog:'1'}),{signal});
        if (!res.ok) throw Error();
        const items = await res.json();
        if (signal.aborted || !box.isConnected) return;
        const exact = items.filter(p=>p.stockEnabled && p.article?.trim().toLowerCase()===q.toLowerCase());
        const canSearchByName = !!part.name?.trim() && q.toLowerCase() !== part.name.trim().toLowerCase();
        hint.textContent = exact.length ? 'Точных совпадений по артикулу · '+exact.length
          : items.length ? 'Выберите подходящую позицию из списка.' : 'Совпадений нет. Попробуйте другое название или артикул.';
        nameSearch.hidden = exact.length > 0 || !canSearchByName;
        addPart.hidden = exact.length > 0;
        nameSearch.textContent = 'Искать по названию заявки: '+part.name;
        const table = document.createElement('table');
        table.setAttribute('aria-label','Варианты номенклатуры');
        const header = table.createTHead().insertRow();
        for (const name of ['Выбор','Полное наименование','Бренд','Причина подбора','Остаток','Доступно','Ед. изм.']) {
          const th = document.createElement('th');
          th.scope = 'col';
          th.textContent = name;
          header.append(th);
        }
        const body = table.createTBody();
        for (const item of items) {
          if (item.id===part.previousId) continue;
          const option = body.insertRow();
          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'm2-part';
          radio.disabled = !item.stockEnabled;
          radio.value = item.id;
          radio.onchange = () => { chosen = item; button.disabled = false; };
          if (!anchor && exact.length===1 && item===exact[0]) {
            radio.checked = true;
            chosen = item;
            button.disabled = false;
          }
          radio.setAttribute('aria-label',catalogLabel(item));
          option.insertCell().append(radio);
          let reason = item.reason;
          if (item.priority === 2 && !anchor)
            reason = '«'+q+'» и «'+item.article+'» совпадают без учёта регистра и разделителей.';
          if (item.priority === 10 && item.sourceCross)
            reason = 'По кросс-артикулу «'+item.sourceCross+'»'+(item.sourceArticle?' позиции '+item.sourceArticle:'')+'. Проверьте применяемость.';
          const amount = value => item.stockEnabled ? Number(value).toLocaleString('ru-RU') : '—';
          for (const value of [item.fullName || item.name,item.brand,
            item.stockEnabled ? reason : 'Без складского учёта. '+reason,
            amount(item.onHand),amount(item.available),item.unit]) {
            option.insertCell().textContent = value || '—';
          }
          option.onclick = event => {
            if (event.target !== radio && !radio.disabled) radio.click();
          };
        }
        if (body.rows.length) results.append(table);
        if (anchor) hint.textContent = results.childElementCount ? 'Кандидаты на замену · проверьте применяемость' : 'Связанных аналогов нет. Введите другой артикул.';
      } catch {
        if (!signal.aborted) hint.textContent = 'Не удалось загрузить справочник. Повторите поиск.';
      }
    },delay);
  }
  nameSearch.onclick = () => { input.value = part.name.trim(); search(0); };
  input.oninput = () => search(250);
  button.onclick = async () => {
    const selected = chosen;
    if (!selected || !await lineWarnings.ask(button,part.previousId?'Переназначить номенклатуру?':'Привязать номенклатуру?',part.linked || 'Не привязана',
      catalogLabel(selected),'Исходная заявка сохранится. Строка останется на M2 до завершения подбора.',card.number,
      {field:'Номенклатура',item:'Заявка клиента · '+original,action:'Привязать'})) return;
    if (!box.isConnected || selected!==chosen) return;
    button.disabled = true;
    try {
      await send('/ui/lines/'+card.id+'/catalog',{version:card.version,previousId:part.previousId || undefined,nomenclatureId:selected.id,confirmed:true});
    } finally { button.disabled = !chosen; }
  };
  search(0,part.previousId);
}
