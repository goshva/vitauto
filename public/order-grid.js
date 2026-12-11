// Делегирование сохраняет переходы после обновления реестра через HTMX.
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
  if (!event.detail.failed || !mark.matches('.row-mark')) return;
  mark.checked = mark.defaultChecked;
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
document.addEventListener('change', event => {
  const select = event.target;
  if (!select.matches('.column-jump') || !select.value) return;
  const grid = select.closest('.order-grid');
  const viewport = grid.querySelector('.grid-scroll');
  const column = grid.querySelector('th[data-column-id="' + CSS.escape(select.value) + '"]');
  grid.querySelector('.jump-target')?.classList.remove('jump-target');
  column.classList.add('jump-target');
  viewport.scrollLeft += column.getBoundingClientRect().left - viewport.getBoundingClientRect().left - 12;
});
