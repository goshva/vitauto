const lineWarnings = (() => {
  const dialog = document.querySelector('#line-warning');
  const restore = document.querySelector('#restore-line-warnings');
  const checkbox = dialog.querySelector('[name=mute]');
  const storageKey = 'vitauto.warnings.v1.' + dialog.dataset.actor;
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
    restore.hidden = !muted.size;
    for (const button of document.querySelectorAll('button[data-warning-key]')) {
      label(button, button.dataset.warningKey, button.dataset.actionLabel);
    }
  }
  restore.onclick = () => {
    try { localStorage.removeItem(storageKey); }
    catch { restore.textContent = 'Хранилище браузера недоступно'; return; }
    refresh();
    restore.closest('dialog').close();
  };
  window.addEventListener('storage', e => { if (!e.key || e.key === storageKey) refresh(); });
  refresh();

  function ask(button, title, before, after, effect, context,
    {field='Этап', item='', extra=[], action=button.dataset.actionLabel || 'Подтвердить'} = {}) {
    const key = button.dataset.warningKey;
    if (read().has(key)) return Promise.resolve(true);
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
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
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
    button.onclick = () => dialog.close(button.dataset.choice);
  }
  return {ask, label};
})();

// Общая проверка перед отправкой правки из таблицы и карточки.
function confirmLineEdit(button, field, title, before, after, status) {
  const consequences = {
    quantity: 'Изменятся суммы и потребность в деталях. Проверьте уже оформленные закупки, резерв и отгрузку.',
    cost_price: 'Изменятся себестоимость и прибыль в отчётах.',
    sale_price: 'Цена будет задана вручную. Коэффициент сбросится, сумма продажи изменится.',
    coefficient: 'При ненулевой РРЦ цена продажи будет пересчитана по новому коэффициенту.',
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
