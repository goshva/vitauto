// Делегирование сохраняет переходы после обновления реестра через HTMX.
function syncPageMark() {
  const mark = document.querySelector('.page-mark');
  if (mark) mark.indeterminate = mark.hasAttribute('data-mixed');
}
syncPageMark();
document.addEventListener('htmx:afterSwap', syncPageMark);
document.addEventListener('htmx:afterRequest', event => {
  const mark = event.detail.elt;
  if (event.detail.failed && mark.matches('[data-testid="step-next"]')) {
    const hint = document.querySelector('[data-testid="actions-hint"]');
    let message = 'Не удалось переместить строку. Обновите список.';
    try { message = JSON.parse(event.detail.xhr.responseText).message || message; } catch {}
    if (hint) { hint.setAttribute('role', 'alert'); hint.textContent = message; }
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

  // Якорь хранится по id, поскольку после отметки HTMX заменяет строки.
  let anchor, range, pending=false, rangeFocus;
  const rowsOf = row => [...row.parentElement.rows].filter(r=>r.matches('.line-row:not([hidden])'));
  const between = (rows,from,to) => rows.slice(Math.min(from,to),Math.max(from,to)+1);
  function markRange(rows,selected) {
    const form=document.querySelector('#lines-filter');
    if (!form || pending || !rows.length) return;
    pending=true;
    const active=document.activeElement.closest(cellSelector);
    rangeFocus=active && {id:active.parentElement.dataset.rowId,index:active.cellIndex};
    const controls=document.querySelectorAll('.row-mark,.page-mark');
    controls.forEach(mark=>mark.disabled=true);
    const values=Object.fromEntries(new FormData(form));
    values.ids=rows.map(row=>row.dataset.rowId).join(',');
    values.selected=String(selected);
    const finish=()=>{
      pending=false;
      rangeFocus=null;
      controls.forEach(mark=>mark.disabled=false);
      if (form.isConnected) {
        const hint=document.querySelector('[data-testid="actions-hint"]');
        if (hint) hint.textContent='Не удалось подтвердить выделение. Обновите список.';
      }
    };
    htmx.ajax('POST','/ui/lines/select-page',{target:'#lines-panel',swap:'outerHTML',values}).then(finish,finish);
  }
  document.addEventListener('change',event=>{
    if (event.target.matches('.page-mark')) anchor=null;
    if (event.target.matches('.row-mark')) anchor=event.target.dataset.rowId;
  },true);
  document.addEventListener('mousedown',event=>{
    const cell=event.target.closest(cellSelector);
    if (!event.shiftKey || !cell || event.target.closest('form,textarea,select,input:not(.row-mark)')) return;
    const active=document.activeElement.closest(cellSelector);
    if (!anchor && active) anchor=active.parentElement.dataset.rowId;
    event.preventDefault();
  });
  document.addEventListener('click',event=>{
    const cell=event.target.closest(cellSelector);
    if (!cell || event.target.closest('form,select,textarea,input:not(.row-mark)')) return;
    const row=cell.parentElement;
    if (!event.shiftKey) {
      anchor=row.dataset.rowId;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    const rows=rowsOf(row);
    const end=rows.indexOf(row);
    let start=rows.findIndex(r=>r.dataset.rowId===anchor);
    if (start<0) start=end;
    const first=rows[start].querySelector('.row-mark');
    // У checkbox checked меняется до события click, defaultChecked — состояние сервера.
    const selected=start!==end || !first.defaultChecked;
    anchor=rows[start].dataset.rowId;
    focusCell(cell);
    markRange(between(rows,start,end),selected);
  },true);
  document.addEventListener('keydown',event=>{
    if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
        !['ArrowUp','ArrowDown'].includes(event.key)) return;
    const cell=event.target.closest(cellSelector);
    if (!cell || event.target.closest('form,select,textarea,input:not(.row-mark)')) return;
    event.preventDefault();
    if (pending) return;
    const row=cell.parentElement;
    if (!range) {
      const rows=rowsOf(row);
      const start=rows.indexOf(row);
      range={rows,start,end:start};
      anchor=row.dataset.rowId;
    }
    const {rows,start}=range;
    const end=range.end+(event.key==='ArrowUp'?-1:1);
    if (!rows[end]) return;
    range.end=end;
    rows.forEach((r,i)=>r.classList.toggle('range-preview',i>=Math.min(start,end) && i<=Math.max(start,end)));
    focusCell(rows[end].cells[cell.cellIndex]);
  });
  function finishRange(save) {
    if (!range) return;
    const {rows,start,end}=range;
    range=null;
    rows.forEach(r=>r.classList.remove('range-preview'));
    if (save && rows[start].isConnected) markRange(between(rows,start,end),true);
  }
  document.addEventListener('keyup',event=>{ if (event.key==='Shift') finishRange(true); });
  document.addEventListener('keydown',event=>{ if (event.key==='Escape') finishRange(false); });
  window.addEventListener('blur',()=>finishRange(false));

  function focusGrid() {
    const grid = document.querySelector('.grid-scroll');
    const previous = restore;
    restore = null;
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
    restore = cell ? {id:cell.parentElement.dataset.rowId,index:cell.cellIndex} : rangeFocus;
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
    if (!cell || event.target.closest('button,input,textarea,select,a,form') || !window.getSelection().isCollapsed) return;
    focusCell(cell);
  });
  document.addEventListener('keydown', event=>{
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
  if (existing) { existing.elements.value.focus(); return; }
  const form = document.createElement('form');
  form.className = 'inline-line-editor';
  const input = document.createElement(trigger.dataset.editor === 'textarea' ? 'textarea' : 'input');
  if (trigger.dataset.editor === 'number') { input.type = 'number'; input.step = 'any'; }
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
  if (input.type !== 'checkbox') input.select();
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
  cancel.onclick = close;
  input.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled) return;
    const {field, title, value: before, status} = trigger.dataset;
    const value = input.type === 'checkbox' ? input.checked : input.value || null;
    const old = input.type === 'checkbox' && before !== '' ? before === 'true' : before;
    if (!await confirmLineEdit(save, field, title, old, value, status)) return;
    save.dataset.value = input.type === 'checkbox' ? String(value === true) : String(value ?? '');
    save.hidden = true; cancel.hidden = true;
    save.disabled = cancel.disabled = input.disabled = true;
    try {
      const id = trigger.closest('td').dataset.rowId;
      const response = await fetch('/lines/'+encodeURIComponent(id), {
        method:'PATCH', headers:{'Content-Type':'application/json','If-Match':trigger.dataset.version},
        body:JSON.stringify({field,value,confirmed:true}),
      });
      if (!response.ok) throw Error((await response.json()).message || 'Не удалось сохранить.');
      document.querySelector('#lines-filter').requestSubmit();
      close();
    } catch (error) { message.textContent = error.message; }
    finally { save.disabled = cancel.disabled = input.disabled = false; }
  };
});
