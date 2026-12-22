const lineWarnings = (() => {
  const dialog = document.querySelector('#line-warning');
  const restore = document.querySelector('#restore-line-warnings');
  if (!dialog) {
    // Экран без модального окна правки (неопознанные позиции не-админу не дают кнопок).
    window.confirmLineEdit = () => Promise.resolve(true);
    return { ask: () => Promise.resolve(true), label: () => {}, foldRows: () => {} };
  }
  const checkbox = dialog.querySelector('[name=mute]');
  let foldedRows = [];
  let foldTimer;
  let folding = false;
  let beforeApplyAction;
  const storageKey = 'vitauto.warnings.v1.' + dialog.dataset.actor;
  function restoreFoldedRows() {
    clearTimeout(foldTimer);
    for (const row of foldedRows) {
      row.classList.remove('step-folding','step-folded');
      row.style.removeProperty('height');
      for (const cell of row.cells) cell.style.removeProperty('height');
    }
    foldedRows = [];
  }
  async function foldRows(ids) {
    foldedRows = ids.map(id => [...document.querySelectorAll('#lines-body tr[data-row-id]')]
      .find(row => row.dataset.rowId === id)).filter(Boolean);
    for (const row of foldedRows) {
      const height = row.getBoundingClientRect().height;
      row.style.height = `${height}px`;
      for (const cell of row.cells) cell.style.height = `${cell.getBoundingClientRect().height}px`;
      row.offsetHeight;
      row.classList.add('step-folding');
    }
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 25 : 270;
    requestAnimationFrame(() => foldedRows.forEach(row => row.classList.add('step-folded')));
    await new Promise(resolve => setTimeout(resolve, duration));
    foldTimer = setTimeout(restoreFoldedRows, 12000);
  }
  document.body.addEventListener('htmx:responseError', event => {
    if (event.detail?.elt?.matches?.('[data-step-warning]')) restoreFoldedRows();
  });
  document.body.addEventListener('htmx:sendError', event => {
    if (event.detail?.elt?.matches?.('[data-step-warning]')) restoreFoldedRows();
  });
  document.body.addEventListener('htmx:afterSwap', event => {
    if (event.detail?.target?.id === 'lines-panel') {
      clearTimeout(foldTimer);
      foldedRows = [];
    }
  });
  dialog.addEventListener('cancel', event => { if (folding) event.preventDefault(); });
  function read() {
    try {
      const keys = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return new Set(Array.isArray(keys) ? keys.filter(k => typeof k === 'string') : []);
    } catch { return new Set(); }
  }
  function label(button, key, action) {
    button.dataset.warningKey = key;
    button.dataset.actionLabel = action;
    button.textContent = read().has(key) ? (key.startsWith('edit.') ? 'Подтвердить' : 'Подтвердить · ' + action) : action;
  }
  function refresh() {
    const muted = read();
    if (restore) restore.hidden = !muted.size;
    for (const button of document.querySelectorAll('button[data-warning-key]')) {
      label(button, button.dataset.warningKey, button.dataset.actionLabel);
    }
  }
  if (restore) restore.onclick = () => {
    try { localStorage.removeItem(storageKey); }
    catch { restore.textContent = 'Хранилище браузера недоступно'; return; }
    refresh();
    restore.closest('dialog').close();
  };
  window.addEventListener('storage', e => { if (!e.key || e.key === storageKey) refresh(); });
  refresh();

  function ask(button, title, before, after, effect, context,
    {field='Этап', item='', extra=[], action=button.dataset.actionLabel || 'Подтвердить', beforeApply} = {}) {
    const key = button.dataset.warningKey;
    if (read().has(key)) return beforeApply ? Promise.resolve(beforeApply()).then(() => true) : Promise.resolve(true);
    if (dialog.open) return Promise.resolve(false);
    dialog.querySelector('h2').textContent = title;
    const description = dialog.querySelector('#warning-item');
    description.hidden = !item;
    description.textContent = item;
    const body = dialog.querySelector('tbody');
    body.replaceChildren();
    for (const [name, from, to] of [[field, before, after], ...extra]) {
      const row = body.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = name;
      row.append(heading);
      const oldValue = row.insertCell();
      const newValue = row.insertCell();
      oldValue.textContent = from;
      newValue.textContent = to;
      if (row.sectionRowIndex === 0) {
        oldValue.dataset.before = '';
        newValue.dataset.after = '';
      }
      if (from !== to) newValue.className = 'changed';
    }
    dialog.querySelector('[data-choice="apply"]').textContent = action;
    dialog.querySelector('#warning-effect').textContent = effect;
    dialog.querySelector('#warning-context').textContent = context + ' Действие будет записано в журнал под вашим именем.';
    checkbox.checked = false;
    dialog.returnValue = '';
      dialog.classList.remove('step-transitioning');
      beforeApplyAction = beforeApply;
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
          dialog.classList.remove('step-transitioning');
          folding = false;
          beforeApplyAction = undefined;
        const choice = dialog.returnValue;
        if (checkbox.checked && (choice === 'apply' || choice === 'cancel')) {
          const muted = read();
          muted.add(key);
          try { localStorage.setItem(storageKey, JSON.stringify([...muted])); }
          catch { /* При недоступном хранилище продолжаем предупреждать. */ }
          refresh();
        }
        resolve(choice === 'apply');
      }, {once:true});
      dialog.showModal();
    });
  }
  for (const button of dialog.querySelectorAll('[data-choice]')) {
    button.onclick = async () => {
      const choice = button.dataset.choice;
      if (choice === 'apply' && typeof beforeApplyAction === 'function') {
        folding = true;
        dialog.classList.add('step-transitioning');
        dialog.querySelectorAll('[data-choice]').forEach(control => { control.disabled = true; });
        try {
          await Promise.race([
            Promise.resolve().then(beforeApplyAction).catch(() => {}),
            new Promise(resolve => setTimeout(resolve, 650)),
          ]);
        }
        finally { dialog.close(choice); }
      } else dialog.close(choice);
    };
  }
  return {ask, label, foldRows};
})();

// Общая проверка перед отправкой правки из таблицы и карточки.
function confirmLineEdit(button, field, title, before, after, status) {
  const consequences = {
    quantity: 'Изменятся суммы и потребность в деталях. Проверьте уже оформленные закупки, резерв и отгрузку.',
    cost_price: 'Изменятся себестоимость и прибыль в отчётах.',
    sale_price: 'Цена будет задана вручную. Коэффициент будет рассчитан от себестоимости, сумма продажи изменится.',
    markup_percent: '20 означает наценку 20% и коэффициент 1,20. Цена пересчитается от РРЦ или, если она не задана, от себестоимости.',
    coefficient: 'Множитель 1,20 означает наценку 20%. Цена пересчитается от РРЦ или, если она не задана, от себестоимости.',
    rrc: 'Изменится база для расчёта цены. Проверьте цену продажи и коэффициент.',
    norm_hours: 'Количество нормо-часов влияет на стоимость работ.',
    signed_original: 'Отметка о подписи влияет на возможность закрытия строки.',
    order_date: 'Изменятся дата строки, сортировка и отбор по периоду. Дата документа останется прежней.',
    internal_order_number: 'Номер изменится только в этой строке. Номер заказа в шапке останется прежним.',
    client_order_number: 'Изменится номер заявки клиента для этой строки.',
    vehicle_plate: 'Изменится госномер в заявке. Карточка автомобиля останется прежней.',
    fact_name: 'Исправится название в заявке клиента. Подобранная деталь останется прежней.',
    fact_article: 'Исправится артикул заявки. Проверьте соответствие подобранной детали.',
    fact_qty: 'Изменится запрошенное количество. Количество продажи останется прежним.',
    fact_unit: 'Изменится единица измерения в заявке клиента. Проверьте количество.',
    territory: 'Изменится территория, указанная для этой строки.',
    urgency: 'Сотрудники увидят новый приоритет заказа.',
    comment: 'Прежний комментарий будет заменён.',
    comment2: 'Прежний дополнительный комментарий будет заменён.',
  };
  const show = v => v == null || v === '' ? 'Не заполнено' : v === true ? 'Да' : v === false ? 'Нет' : String(v);
  return lineWarnings.ask(button, 'Изменить поле «' + title + '»?', show(before), show(after),
    consequences[field] || 'Изменение увидят все пользователи с доступом к строке.',
    (status ? 'Статус строки — «' + status + '». ' : '') + 'Связанные документы и складские движения автоматически не исправятся.',
    {field:title, action:'Сохранить'});
}
