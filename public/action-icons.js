// Одинаковые действия в статических формах, HTMX-фрагментах и диалогах.
// Текст остаётся в DOM для доступного имени и обработчиков подтверждения.
(() => {
  const paths = {
    excel:'M4 2h11l5 5v15H4zM14 2v6h6M9 11l6 8M15 11l-6 8',
    csv:'M4 2h11l5 5v15H4zM14 2v6h6M8 12h2m4 0h2M8 16h2m4 0h2',
    add:'M12 4v16M4 12h16',
    edit:'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4',
    save:'M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8',
    search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
    eye:'M2 12Q12 -3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    check:'M4 12l5 5L20 6',
    done:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
    close:'M6 6l12 12M6 18 18 6',
    stop:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M5 5l14 14',
    reset:'M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6',
    back:'M20 12H4m7-7-7 7 7 7',
    next:'M4 12h16m-7-7 7 7-7 7',
    share:'M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z M7.68 10.66 16.32 6.34 M7.68 13.34 16.32 17.66',
    play:'M7 4v16l13-8z',
    filter:'M3 4h18l-7 9v6l-4 2v-8z',
    columns:'M3 4h18v16H3zM9 4v16M15 4v16',
    list:'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
    tasks:'M9 6h12M9 12h12M9 18h12M2 5l2 2 3-4M2 11l2 2 3-4M2 17l2 2 3-4',
    clear:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM8 12h8',
    print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
    cart:'M2 3h3l3 13h11l3-10H6M10 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0M19 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0M14 8v5M11.5 10.5h5',
    money:'M3 5h18v14H3zM3 9h18M7 14h3M14 14l2 2 3-4',
    send:'M2 10 22 2l-8 20-3-9zM11 13 22 2',
    truck:'M2 17V5h12v12H8M14 9h5l3 4v4h-2M14 17h2M8 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M21 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
    receive:'M3 13v7h18v-7M12 3v12M7 10l5 5 5-5',
    upload:'M3 14v6h18v-6M12 16V3M7 8l5-5 5 5',
    warehouse:'M2 21V8l10-5 10 5v13M6 21V10h12v11M6 14h12M6 18h12',
    box:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
    move:'M3 7h18l-4-4M21 17H3l4 4',
    link:'M10 14l4-4M8 10l-3 3a4.25 4.25 0 0 0 6 6l3-3M10 8l3-3a4.25 4.25 0 0 1 6 6l-3 3',
    calendar:'M3 5h18v16H3zM7 3v4M17 3v4M3 10h18M9 15h6M12 12v6',
    lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
    route:'M7 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M7 6h10a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h14m-4-4 4 4-4 4',
    login:'M14 3h6v18h-6M3 12h13M11 7l5 5-5 5',
    logout:'M10 3H4v18h6M8 12h13M16 7l5 5-5 5',
    admin:'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM8 12l3 3 5-6',
    manager:'M3 7h18v13H3zM8 7V4h8v3M3 12q9 4 18 0M12 12v3',
    mechanic:'M21 6a6 6 0 0 1-7 8l-7 7a3 3 0 0 1-4-4l7-7a6 6 0 0 1 8-7l-4 4 3 3z',
    bell:'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zM10 20q2 3 4 0',
  };
  const labels = [
    [/^Скачать шаблон Excel/,'excel'], [/^Скачать шаблон CSV/,'csv'],
    [/^Сохранить/i,'save'], [/^Войти/,'login'], [/^Выйти/,'logout'],
    [/^Администратор/,'admin'], [/^Менеджер/,'manager'], [/^Механик/,'mechanic'], [/^Кладовщик/,'warehouse'],
    [/^Вернуть предупреждения/,'bell'], [/^Мои задачи/,'tasks'], [/^(Все строки|Раскрыть состав|Показать все)/,'list'],
    [/^Настроить столбцы/,'columns'], [/^Снять (все|выделение)/,'clear'], [/^Снять с плана/,'stop'],
    [/^(Найти|Показать|Поиск)/,'search'], [/^Применить/,'filter'], [/^(Повторить|Сбросить)/,'reset'],
    [/^Печать/,'print'], [/^Загрузить/,'upload'], [/^Проверить/,'tasks'],
    [/^(Просмотр|Подтвердить просмотр)/,'eye'], [/^(Редактировать|Изменить|Заполнить|✎)/,'edit'],
    [/^(Подобрать|Привязать|Опознать|Подставить|Подтвердить и привязать)/,'link'],
    [/^(Создать закупку|Новая закупка|Заказ поставщику)/,'cart'], [/^(\+|Добавить|Создать)/,'add'],
    [/^(Деактивировать|Отменён|Отменить|Отказ)/,'stop'], [/^(×|Отмена|Закрыть)/,'close'],
    [/^(Вернуться|Назад|Возврат|Оформить возврат)/,'back'], [/^(В работе|Запустить)/,'play'],
    [/^(Подтвердить оплату|Оплач|Оплат)/,'money'], [/^(Отправ|Передать)/,'send'],
    [/^(В пути|Отгру)/,'truck'], [/^(При[её]м|Провести при[её]м|Принять)/,'receive'],
    [/^(Разместить|На склад)/,'warehouse'], [/^Переместить/,'move'],
    [/^(На комплектацию|Комплектация|Сформировать задание)/,'box'], [/^(Зарезервировать|Резерв|Закрыт)/,'lock'],
    [/^Запланировать/,'calendar'], [/^Назначить процесс/,'route'],
    [/^(Собрано|Отметить|Подтвердить выполнение|Активировать|Завершить)/,'done'],
    [/^(Далее|Следующий|Перейти)/,'next'], [/^(Подтвер|Выполн|Провед)/,'check'],
  ];
  const selector='button,a.btn,a.sheet-download,.dir-controls > a';
  const ns='http://www.w3.org/2000/svg';
  function decorate(el) {
    if (el.closest('.customer-sections,.section-filters,.product-import,#package-move') || el.matches('[data-add-car],[data-testid="manual-create"],[data-testid="paste-submit"]')) return;
    const aria=el.getAttribute('aria-label');
    const text=el.textContent.replace(/\s+/g,' ').trim();
    if (el.matches('.password button')) { el.title=aria; return; }
    if (el.closest('.oa, .card-reserve, .card-returns, .line-quick, .card-goal, #line-warning, .navbar, .pick-ready, .batch-review, [data-card-process], .order-browser, .selection-tools')) return;
    // В этих кнопках текст является значением поля или результатом поиска.
    if (el.matches('.supply-match button,.supply-action[data-zone],.edit-grid-value,.task-label,.catalog-options button,[data-testid^="match-apply-"],.card-parts-toggle,[data-testid="review-transfers"]')) {
      el.title=aria || text;
      return;
    }
    const label=el.closest('.demo-login') ? el.firstChild.textContent.trim() :
      ['×','+','✎'].includes(text) ? aria || el.title || text : text;
    if (!label) return;
    const action=el.dataset.actionLabel || label;
    const key=el.matches('[data-copy-card]') ? 'share' :
      el.matches('.catalog-picker') ? 'link' : el.matches('.offer-add') ? 'add' :
      el.matches('.open-line-card:not(.fill-shipment)') ? (text==='✎'?'edit':'eye') :
      labels.find(([pattern])=>pattern.test(action))?.[1] || 'next';
    const title=label;
    if (!el.hasAttribute('data-icon') && el.title && el.title!==title && !el.hasAttribute('aria-description'))
      el.setAttribute('aria-description',el.title);
    el.title=title;
    if (el.dataset.icon===key && el.querySelector(':scope > .action-glyph')) return;
    el.dataset.icon=key;
    el.querySelector(':scope > .action-glyph')?.remove();
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('class','action-glyph');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',paths[key]);
    svg.append(path);
    el.append(svg);
  }
  function scan(root) {
    if (root.matches(selector)) decorate(root);
    root.querySelectorAll(selector).forEach(decorate);
  }
  scan(document.body);
  new MutationObserver(records=>{
    for (const record of records) {
      const owner=record.target.parentElement?.closest(selector);
      if (record.target.matches?.(selector)) decorate(record.target);
      else if (owner) decorate(owner);
      else for (const node of record.addedNodes) if (node.nodeType===1) scan(node);
    }
  }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-label']});
})();
