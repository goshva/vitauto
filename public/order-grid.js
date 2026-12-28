// Делегирование сохраняет переходы после обновления реестра через HTMX.
const readinessTip = document.createElement('div');
readinessTip.className='readiness-tip';
readinessTip.hidden=true;
document.body.append(readinessTip);
function showReadiness(event) {
  const icon=event.target.closest('.row-mark[data-ready]');
  if (!icon) return;
  icon.removeAttribute('title');
  readinessTip.textContent=icon.getAttribute('aria-description');
  readinessTip.hidden=false;
  const rect=icon.getBoundingClientRect();
  readinessTip.style.left=Math.max(6,Math.min(rect.right+8,innerWidth-readinessTip.offsetWidth-6))+'px';
  readinessTip.style.top=Math.max(6,Math.min(rect.top-6,innerHeight-readinessTip.offsetHeight-6))+'px';
}
function hideReadiness() { readinessTip.hidden=true; }
for (const name of ['pointerover','focusin']) document.addEventListener(name,showReadiness);
for (const name of ['pointerout','focusout','scroll','htmx:beforeSwap']) document.addEventListener(name,hideReadiness,true);

document.addEventListener('htmx:responseError',event=>{
  const button=event.detail.elt;
  if (!button?.matches('[data-testid="prepare-shipment"],[data-testid="prepare-purchase"]')) return;
  const hint=button.closest('.selection-tools')?.querySelector('[data-testid="actions-hint"]');
  if (!hint) return;
  let reason;
  try { reason=JSON.parse(event.detail.xhr.responseText).message; } catch {}
  hint.textContent=reason || 'Не удалось выполнить действие. Обновите список заданий.';
  hint.setAttribute('role','alert');
});
document.addEventListener('keydown',e=>{ if(e.key==='Escape') hideReadiness(); });
function countOrderSend(dialog) {
  const count=[...dialog.querySelectorAll('input[name=group]:checked')].reduce((n,box)=>n+Number(box.dataset.count),0);
  const submit=dialog.querySelector('button[type=submit]');
  submit.disabled=!count;
  submit.textContent='Отправить ('+count+')';
}
document.addEventListener('click', event=>{
  const button=event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-cancel-send')) return button.closest('dialog').close();
  if (!button.matches('[data-send-order],[data-all-ready]')) return;
  const dialog=button.closest('tr').querySelector('.send-dialog');
  for (const box of dialog.querySelectorAll('input[name=group]')) {
    if (!box.hasAttribute('data-receipt')) box.checked=true;
    else if (!dialog.open) box.checked=false;
  }
  countOrderSend(dialog);
  if (!dialog.open) dialog.showModal();
});
document.addEventListener('change',event=>{
  if (event.target.matches('.send-dialog input[name=group]')) countOrderSend(event.target.closest('dialog'));
});
document.addEventListener('htmx:afterRequest',event=>{
  if (event.detail.failed && event.detail.elt.matches('.send-dialog form'))
    event.detail.elt.querySelector('[role=alert]').textContent='Не удалось подтвердить результат. Обновите список перед повторной отправкой.';
});
function syncPageMark() {
  const mark = document.querySelector('.page-mark');
  if (mark) mark.indeterminate = mark.hasAttribute('data-mixed');
}
syncPageMark();
document.addEventListener('htmx:afterSwap', syncPageMark);
document.addEventListener('htmx:afterRequest', event => {
  const mark = event.detail.elt;
  const {failed, xhr} = event.detail;
  if (failed && xhr.status === 409 && mark.matches('.row-mark, .page-mark, .pick-ready')) {
    let problem;
    try { problem = JSON.parse(xhr.responseText); } catch { /* Используем обычную подсказку ниже. */ }
    if (problem?.code === 'different_orders' && problem.message) {
      if (mark.matches('input')) {
        mark.checked = mark.defaultChecked;
        syncPageMark();
      } else {
        const menu = mark.closest('details');
        if (menu) menu.open = false;
      }
      document.body.dispatchEvent(new CustomEvent('vitauto:notify', {detail:{message:problem.message}}));
      return;
    }
  }
  if (event.detail.failed && mark.matches('[data-testid="step-next"], .clone-form, .pick-ready')) {
    const hint = document.querySelector('[data-testid="actions-hint"]');
    let message = 'Не удалось переместить строку. Обновите список.';
    try { message = JSON.parse(event.detail.xhr.responseText).message || message; } catch {}
    if (hint) { hint.setAttribute('role', 'alert'); hint.textContent = message; }
    if (mark.matches('.clone-form')) {
      mark.querySelector('[role="alert"]').textContent = message;
      return;
    }
    const menu = mark.closest('details');
    if (menu) menu.open = false;
  }
  if (!event.detail.failed || !mark.matches('.row-mark, .page-mark')) return;
  mark.checked = mark.defaultChecked;
  syncPageMark();
  const hint = document.querySelector('[data-testid="actions-hint"]');
  if (hint) {
    hint.setAttribute('role', 'alert');
    hint.textContent = 'Не удалось сохранить выбор. Обновите список и повторите.';
    try { hint.textContent = JSON.parse(event.detail.xhr.responseText).message || hint.textContent; } catch {}
  }
});
document.addEventListener('click', event => {
  for (const open of document.querySelectorAll('.order-commands[open], .order-filters[open]')) {
    if (!open.contains(event.target)) open.open = false;
  }
});
document.addEventListener('toggle', event => {
  if (event.target.matches('.order-filters') && !event.target.open) event.target.closest('form').reset();
}, true);
document.addEventListener('keydown', event => {
  const open = document.querySelector('.order-commands[open], .order-filters[open]');
  if (open && event.key === 'Escape') {
    open.open = false;
    open.querySelector('summary').focus();
  }
});
const columnStorageKey = 'vitauto.lines.hiddenColumns.v1';
let hiddenColumns = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(columnStorageKey));
  if (Array.isArray(saved)) hiddenColumns = new Set(saved);
} catch {}

function applyColumnSettings() {
  const grid = document.querySelector('.order-grid');
  if (!grid) return;
  const table = grid.querySelector('.canon-lines');
  const controls = grid.querySelectorAll('.column-options input');
  const headers = table.tHead.rows[1].cells;
  for (const [index, control] of controls.entries()) {
    const hidden = hiddenColumns.has(control.value);
    control.checked = !hidden;
    if (headers[index].hidden === hidden) continue;
    headers[index].hidden = hidden;
    for (const row of table.tBodies[0].rows) row.cells[index].hidden = hidden;
  }
  let offset = 0;
  for (const group of table.tHead.rows[0].cells) {
    group.dataset.fullSpan ??= String(group.colSpan);
    const end = offset + Number(group.dataset.fullSpan);
    let visible = 0;
    while (offset < end) if (!headers[offset++].hidden) visible++;
    group.hidden = visible === 0;
    group.colSpan = visible || 1;
  }
}

function saveColumnSettings() {
  applyColumnSettings();
  try { localStorage.setItem(columnStorageKey, JSON.stringify([...hiddenColumns])); } catch {}
}

applyColumnSettings();
document.addEventListener('htmx:afterSwap', applyColumnSettings);

// При обновлении панели сохраняем текущие фильтры, включая выбор «Мои задачи».
function refreshAfterCatalog(id) {
  const form = document.querySelector('#lines-filter');
  const buttons = [...document.querySelectorAll('.canon-lines td:not([hidden]) .catalog-picker')];
  const index = buttons.findIndex(button=>button.dataset.id===id);
  if (!form) return location.reload();
  if (index >= 0) {
    const group = buttons[index].dataset.group;
    const candidates = [...buttons.slice(index+1),...buttons.slice(0,index)]
      .filter(button=>button.dataset.group===group).map(button=>button.dataset.id);
    form.dispatchEvent(new CustomEvent('catalog:bound',{bubbles:true,detail:{id,candidates}}));
  }
  form.requestSubmit();
}

// Стрелки перемещают фокус в пределах реестра. Внутри редактора
// или открытого списка управление остаётся у самого поля.
(() => {
  const cellSelector = '.canon-lines tbody tr.line-row > td';
  const picker = 'td:not([hidden]) .catalog-picker';
  let restore;
  let binding;
  const markRequests = new WeakMap();
  document.addEventListener('htmx:beforeRequest', ({detail}) => {
    const mark = detail.elt;
    if (!mark.matches('.row-mark, .page-mark, .pick-ready')) return;
    const grid = mark.closest('#lines-panel')?.querySelector('.grid-scroll');
    if (!grid) return;
    // HTMX отключает флажки во время запроса, поэтому activeElement уже не указывает на строку.
    markRequests.set(detail.xhr, {
      id: mark.dataset.rowId, top:grid.scrollTop, left:grid.scrollLeft,
      y: mark.matches('.row-mark') ? mark.getBoundingClientRect().top : null,
    });
  });
  function restoreMark({detail}) {
    const saved = markRequests.get(detail.xhr);
    if (!saved) return;
    const grid = document.querySelector('#lines-panel .grid-scroll');
    if (!grid) return;
    restore = null;
    grid.scrollLeft = saved.left;
    grid.scrollTop = saved.top;
    const clicked = saved.id && grid.querySelector('.row-mark[data-row-id="'+CSS.escape(saved.id)+'"]:enabled');
    const checked = clicked ? [] : grid.querySelectorAll('.row-mark:checked:enabled');
    const target = clicked || checked[Math.floor(checked.length / 2)];
    if (target) {
      const bounds = grid.getBoundingClientRect();
      const top = bounds.top + grid.querySelector('thead').offsetHeight;
      const bottom = bounds.top + grid.clientHeight;
      const box = target.getBoundingClientRect();
      const y = clicked ? Math.max(top, Math.min(saved.y, bottom - box.height))
        : (top + bottom - box.height) / 2;
      grid.scrollTop += box.top - y;
    }
    (target || grid.querySelector('.page-mark:enabled') || grid).focus({preventScroll:true});
  }
  document.addEventListener('htmx:afterSwap', restoreMark);
  document.addEventListener('htmx:afterSettle', event => {
    if (!markRequests.has(event.detail.xhr)) return;
    // После замены панели меняется высота панели действий и положение таблицы.
    if (document.activeElement.matches('body, .row-mark, .page-mark, .grid-scroll')) restoreMark(event);
    markRequests.delete(event.detail.xhr);
  });
  document.addEventListener('catalog:bound',event=>{ binding=event.detail; });
  document.addEventListener('htmx:responseError',()=>{ binding=null; });

  function focusCell(cell) {
    if (!cell || cell.hidden) return;
    const target = cell.querySelector('.catalog-picker') ||
      cell.querySelector('button:not([hidden]):not(:disabled),input[type=checkbox]:enabled,a[href]');
    // У select стрелки сразу меняют поставщика. Вход в него — только по Enter.
    const control = cell.querySelector('select') ? null : target;
    if (!control) cell.tabIndex = -1;
    (control || cell).focus({preventScroll:true});
  }

  function focusGrid() {
    const grid = document.querySelector('.grid-scroll');
    const previous = restore;
    restore = null;
    if (grid && previous?.scroll) {
      grid.scrollTop = previous.scroll.top;
      grid.scrollLeft = previous.scroll.left;
    }
    if (grid && binding) {
      const {id,candidates} = binding;
      binding=null;
      const available=new Map([...grid.querySelectorAll(picker)].map(button=>[button.dataset.id,button]));
      const next=candidates.find(key=>available.has(key));
      // Если подбор закончен, остаёмся на карточке последней обработанной строки.
      const target=next ? available.get(next) : grid.querySelector('tr[data-row-id="'+CSS.escape(id)+'"] .open-line-card');
      (target || grid).focus({preventScroll:true});
      return;
    }
    if (!grid || document.activeElement !== document.body || document.querySelector('dialog[open]')) return;
    if (previous) {
      const row = grid.querySelector('tr[data-row-id="'+CSS.escape(previous.id)+'"]');
      const cell = row?.cells[previous.index];
      if (cell && !cell.hidden) return focusCell(cell);
    }
    grid.querySelector(picker)?.focus({preventScroll:true});
  }
  document.addEventListener('htmx:beforeSwap', () => {
    const cell = document.activeElement?.closest(cellSelector);
    const grid = document.activeElement?.closest('.line-quick')?.closest('.grid-scroll');
    restore = cell && {id:cell.parentElement.dataset.rowId, index:cell.cellIndex,
      scroll:grid && {top:grid.scrollTop, left:grid.scrollLeft}};
  });
  document.addEventListener('htmx:afterSettle',focusGrid);
  document.addEventListener('focusin',event=>{
    const cell = event.target.closest(cellSelector);
    if (!cell) return;
    const table = cell.closest('table');
    const grid = table.closest('.grid-scroll');
    const rect = grid.getBoundingClientRect();
    const top = rect.top + table.tHead.offsetHeight;
    const left = rect.left + (cell.cellIndex ? cell.parentElement.cells[0].offsetWidth : 0);
    const bottom = rect.top + grid.clientHeight;
    const right = rect.left + grid.clientWidth;
    const box = (cell.offsetWidth > right-left ? event.target : cell).getBoundingClientRect();
    if (box.top < top) grid.scrollTop += box.top-top;
    else if (box.bottom > bottom) grid.scrollTop += box.bottom-bottom;
    if (!cell.cellIndex) return;
    if (box.left < left) grid.scrollLeft += box.left-left;
    else if (box.right > right) grid.scrollLeft += Math.min(box.right-right,box.left-left);
  });
  document.addEventListener('click', event=>{
    const cell = event.target.closest(cellSelector);
    if (!cell || event.target.closest('button,input,textarea,select,a,form,summary') || !window.getSelection().isCollapsed) return;
    focusCell(cell);
  });
  document.addEventListener('keydown', event=>{
    // Выбор всей страницы — только нажатием на общий флажок.
    if (event.key === ' ' && event.target.matches('.page-mark')) {
      event.preventDefault();
      return;
    }
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const target = event.target;
    const cell = target.closest(cellSelector);
    const key = event.key;
    if (target.matches('.grid-scroll') && key.startsWith('Arrow')) {
      event.preventDefault();
      focusCell(target.querySelector(picker)?.closest('td') || target.querySelector('tbody td:not([hidden])'));
      return;
    }
    if (!cell || target.closest('form,textarea,[contenteditable],input:not([type=checkbox])')) return;
    if (target.matches('select')) {
      if (key==='Escape') focusCell(cell);
      return;
    }
    if (key==='Enter' && target===cell) {
      const select = cell.querySelector('select:enabled');
      if (select) { event.preventDefault(); select.focus(); }
      return;
    }
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)) return;
    event.preventDefault();
    const direction = key==='ArrowLeft' || key==='ArrowUp' ? -1 : 1;
    if (key==='ArrowUp' || key==='ArrowDown') {
      const row = cell.parentElement;
      focusCell(row.parentElement.rows[row.sectionRowIndex+direction]?.cells[cell.cellIndex]);
    } else {
      let next = cell;
      do { next = direction<0 ? next.previousElementSibling : next.nextElementSibling; }
      while (next?.hidden);
      focusCell(next);
    }
  });
  focusGrid();
})();
document.addEventListener('click', event => {
  if (event.target.closest('.configure-columns')) {
    document.querySelector('.column-settings').showModal();
  } else if (event.target.closest('.show-all-columns')) {
    hiddenColumns.clear();
    saveColumnSettings();
  }
});
document.addEventListener('change', event => {
  const control = event.target;
  if (!control.matches('.column-options input')) return;
  if (control.checked) hiddenColumns.delete(control.value);
  else hiddenColumns.add(control.value);
  saveColumnSettings();
});
document.addEventListener('click', event => {
  const trigger = event.target.closest('.edit-grid-value');
  if (!trigger) return;
  const existing = document.querySelector('.inline-line-editor');
  if (existing) {
    if (existing.elements.value.disabled || !existing.querySelector('button').hidden) {
      existing.elements.value.focus();
      return;
    }
    existing.reset();
  }
  const form = document.createElement('form');
  form.className = 'inline-line-editor';
  const input = document.createElement(trigger.dataset.editor === 'textarea' ? 'textarea' : 'input');
  if (trigger.dataset.editor === 'number') { input.type = 'number'; input.step = 'any'; }
  if (trigger.dataset.editor === 'date') input.type = 'date';
  if (trigger.dataset.field === 'planned_shipment_number') input.maxLength = 100;
  input.name = 'value';
  input.value = trigger.dataset.value;
  if (trigger.dataset.editor === 'checkbox') {
    input.type = 'checkbox';
    input.checked = trigger.dataset.value === 'true';
  }
  input.setAttribute('aria-label', trigger.getAttribute('aria-label'));
  const save = document.createElement('button');
  save.dataset.warningKey = 'edit.' + trigger.dataset.field;
  save.dataset.actionLabel = 'Сохранить';
  save.setAttribute('aria-label', 'Сохранить поле «' + trigger.dataset.title + '»');
  save.setAttribute('data-icon', 'save');
  save.innerHTML = '<svg class="action-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8"/></svg>';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Отмена';
  const message = document.createElement('span');
  message.setAttribute('role','status');
  trigger.hidden = true;
  trigger.after(form);
  form.append(input,save,cancel,message);
  input.focus();
  if (input.type !== 'checkbox' && input.type !== 'date') input.select();
  // Кнопка показывается ТОЛЬКО при изменении в связанном input: исходное значение —
  // data-value кнопки (заполняется при создании и после успешной отправки), а не
  // текущее поле (иначе любой ввод сразу делал бы кнопку видимой, и «изменение»
  // нельзя было бы отличить от повторного открытия с тем же значением).
  const initial = () => input.type === 'checkbox' ? String(input.checked) : input.value;
  save.dataset.value = input.type === 'checkbox' ? String(input.checked === true) : input.value;
  function reflect() {
    const changed = input.type === 'checkbox' ? input.checked !== (save.dataset.value === 'true') : input.value !== save.dataset.value;
    save.hidden = !changed;
    cancel.hidden = !changed;
  }
  reflect();
  input.addEventListener('input', reflect);
  input.addEventListener('change', reflect);
  function close() { form.remove(); trigger.hidden = false; trigger.focus(); }
  form.onreset = close;
  cancel.onclick = close;
  input.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled || save.hidden) return;
    const {field, title, value: before, status} = trigger.dataset;
    const value = input.type === 'checkbox' ? input.checked : input.value || null;
    const old = input.type === 'checkbox' && before !== '' ? before === 'true' : before;
    if (!await confirmLineEdit(save, field, title, old, value, status)) return;
    save.hidden = true; cancel.hidden = true;
    save.disabled = cancel.disabled = input.disabled = true;
    try {
      const id = trigger.closest('td').dataset.rowId;
      const response = await fetch('/lines/'+encodeURIComponent(id), {
        method:'PATCH', headers:{'Content-Type':'application/json','If-Match':trigger.dataset.version},
        body:JSON.stringify({field,value,confirmed:true}),
      });
      if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить.');
      const unidPanel = document.querySelector('#unidentified-panel');
      if (unidPanel) {
        const refresh = await fetch('/ui/unidentified/panel', {method:'GET', cache:'no-store'});
        if (refresh.ok) {
          unidPanel.outerHTML = await refresh.text();
          if (window.htmx) window.htmx.process(document.body);
        } else document.querySelector('#lines-filter')?.requestSubmit();
      } else {
        document.querySelector('#lines-filter')?.requestSubmit();
      }
      close();
    } catch (error) { message.textContent = error.message; reflect(); }
    finally { save.disabled = cancel.disabled = input.disabled = false; }
  };
});

document.addEventListener('click', async event => {
  const button=event.target.closest('[data-bulk-reserve]');
  if (!button || button.disabled) return;
  const group=button.closest('.reserve-selection');
  const selection=JSON.parse(group.dataset.reserveLines);
  const full=button.dataset.bulkReserve==='full';
  const question=full ? 'Зарезервировать полностью? При нехватке товара весь выбор останется без изменений.'
    : 'Зарезервировать доступное во всех зонах и отправить недостающее количество в дозаказ?';
  if (!confirm('Выбрано строк · '+selection.length+'. '+question)) return;
  const status=group.querySelector('output');
  const busy=value=>group.querySelectorAll('button').forEach(b=>b.disabled=value);
  busy(true);
  status.textContent='Проверяем остатки…';
  try {
    const response=await fetch('/supply/available',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({selection,full})});
    const result=await response.json();
    if (!response.ok) throw Error(result.message || 'Резерв не выполнен.');
    const text='Зарезервировано · '+result.reservedQty+' · строк в резерве '+result.reserved+' из '+result.total+' · к дозаказу '+result.backordered;
    document.querySelector('#lines-filter').requestSubmit();
    alert(text);
  } catch (error) {
    status.textContent=error.message;
    busy(false);
  }
});

document.addEventListener('change',async event=>{
  const select=event.target;
  if (!select.matches('select[data-line-type]')) return;
  select.disabled=true;
  try {
    const response=await fetch('/ui/lines/'+select.dataset.lineType+'/service-type',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({categoryId:select.value||null,version:Number(select.dataset.version)})
    });
    if (!response.ok) throw new Error((await response.json()).message || 'Вид услуги не сохранён');
    const filter=document.querySelector('#lines-filter');
    if (filter) filter.requestSubmit();
    else location.reload();
  } catch(error) {
    select.value=Array.from(select.options).find(o=>o.defaultSelected)?.value || '';
    select.disabled=false;
    window.alert(error.message);
  }
});
