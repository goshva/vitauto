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
