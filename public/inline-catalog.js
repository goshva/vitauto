// Один выпадающий список для всей таблицы. Строки заменяются HTMX.
document.addEventListener('click', event => {
  const button = event.target.closest('.catalog-picker');
  if (!button) return;
  document.querySelectorAll('.catalog-dropdown:popover-open').forEach(el => el.hidePopover());
  const panel = document.createElement('section');
  panel.popover = 'manual';
  panel.className = 'catalog-dropdown';
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label','Подбор номенклатуры');
  panel.innerHTML = '<strong></strong><input type="search" maxlength="200" autocomplete="off" aria-label="Артикул или название" placeholder="Артикул или название"><small role="status"></small><div class="catalog-options"></div>';
  const input = panel.querySelector('input');
  const status = panel.querySelector('small');
  const results = panel.querySelector('div');
  const actions = document.createElement('div');
  const nameSearch = document.createElement('button');
  nameSearch.type = 'button';
  nameSearch.hidden = true;
  actions.append(nameSearch);
  const addPart = document.createElement('a');
  addPart.href = '/directories?kind=nomenclature';
  addPart.target = '_blank';
  addPart.rel = 'noopener';
  addPart.textContent = 'Добавить позицию в номенклатуру';
  addPart.hidden = true;
  actions.append(addPart);
  panel.append(actions);
  const {fact,query,name,id,version,order,previous,linked} = button.dataset;
  panel.querySelector('strong').textContent = fact || 'Подбор номенклатуры';
  let timer, controller;
  function place() {
    const rect = button.getBoundingClientRect();
    panel.style.left = Math.max(8,Math.min(rect.left,innerWidth-panel.offsetWidth-8))+'px';
    panel.style.top = Math.max(8,Math.min(rect.bottom+3,innerHeight-panel.offsetHeight-8))+'px';
  }
  function search(anchor) {
    clearTimeout(timer);
    controller?.abort();
    results.replaceChildren();
    nameSearch.hidden = true;
    addPart.hidden = true;
    const q = input.value.trim();
    status.textContent = q || anchor ? 'Идёт поиск…' : 'Введите артикул или название.';
    if (!anchor && !q) return;
    const {signal} = controller = new AbortController();
    timer = setTimeout(async () => {
      try {
        const res = await fetch('/ui/unidentified/parts?'+new URLSearchParams(anchor ? {part:anchor} : {q,catalog:'1'}),{signal});
        if (!res.ok) throw Error();
        const items = await res.json();
        if (signal.aborted) return;
        const selectable = items.some(item=>item.stockEnabled && item.id!==previous);
        status.textContent = selectable
          ? 'Выберите позицию · проверьте применяемость аналога'
          : 'Других совпадений нет. Измените запрос.';
        const canSearchByName = !!name?.trim() && q.toLowerCase() !== name.trim().toLowerCase();
        nameSearch.hidden = selectable || !canSearchByName;
        nameSearch.textContent = 'Искать по названию заявки: '+name;
        addPart.hidden = selectable;
        for (const item of items) {
          const option = document.createElement('button');
          option.type = 'button';
          const title = catalogLabel(item);
          option.textContent = title;
          option.disabled = !item.stockEnabled || item.id===previous;
          const reason = document.createElement('small');
          reason.textContent = catalogBalance(item,item.id===previous);
          option.append(reason);
          option.dataset.warningKey = 'catalog.bind';
          option.onclick = async () => {
            if (!await lineWarnings.ask(option,previous?'Переназначить номенклатуру?':'Привязать номенклатуру?',linked || 'Не привязана',title,
              'Данные клиента сохранятся. Строка останется на шаге M2.',order,
              {field:'Номенклатура',item:fact?'Заявка клиента · '+fact:'',action:'Привязать'})) return;
            if (!button.isConnected || signal.aborted) return;
            input.disabled = true;
            results.replaceChildren();
            status.textContent = 'Сохраняем…';
            try {
              const response = await fetch('/ui/lines/'+id+'/catalog',{method:'POST',
                headers:{'Content-Type':'application/json'},
                body:JSON.stringify({previousId:previous,nomenclatureId:item.id,version:Number(version),confirmed:true})});
              if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить привязку.');
              panel.hidePopover();
              refreshAfterCatalog(id);
            } catch (error) {
              input.disabled = false;
              status.textContent = error.message;
            }
          };
          results.append(option);
        }
        place();
      } catch {
        if (!signal.aborted) status.textContent = 'Поиск недоступен. Повторите ввод.';
      }
    },250);
  }
  nameSearch.onclick = () => { input.value = name.trim(); search(); };
  input.oninput = () => search();
  input.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); results.querySelector('button:enabled')?.focus(); }
  };
  results.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); e.target.nextElementSibling?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (e.target.previousElementSibling || input).focus(); }
  };
  // Подтверждение открывается поверх выбора, не сбрасывая выбранную позицию.
  const closeOutside = e => {
    if (!e.target.closest('#line-warning') && !panel.contains(e.target)) panel.hidePopover();
  };
  const escape = e => {
    if (e.key === 'Escape' && !document.querySelector('#line-warning[open]')) {
      panel.hidePopover();
      button.focus();
    }
  };
  document.addEventListener('pointerdown', closeOutside);
  document.addEventListener('keydown', escape);
  const beforeSwap = () => panel.hidePopover();
  panel.ontoggle = e => {
    if (e.newState === 'closed') {
      clearTimeout(timer);
      controller?.abort();
      button.setAttribute('aria-expanded','false');
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('htmx:beforeSwap', beforeSwap);
      panel.remove();
    }
  };
  document.body.append(panel);
  panel.showPopover();
  document.addEventListener('htmx:beforeSwap', beforeSwap, {once:true});
  button.setAttribute('aria-expanded','true');
  place();
  input.value = query.slice(0,200);
  input.focus();
  input.select();
  search(previous);
});
