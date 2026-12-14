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

// Стрелки перемещают фокус в пределах реестра. Внутри редактора
// или открытого списка управление остаётся у самого поля.
(() => {
  const cellSelector = '.canon-lines tbody tr.line-row > td';
  const picker = 'td:not([hidden]) .catalog-picker';
  let restore;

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
    restore = cell && {id:cell.parentElement.dataset.rowId,index:cell.cellIndex};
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
  lineWarnings.label(save, 'edit.' + trigger.dataset.field, 'Сохранить');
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
