(() => {
  const bar = document.getElementById('request-progress');
  if (!bar) return;
  const fill = bar.firstElementChild;
  const activeRequests = new Set();
  let timer;
  let progress = 7;
  let toastTimer;

  const orderColor = (source) => {
    if (!document.querySelector('#lines-panel')) return '';
    const row = source?.closest?.('[data-order-color]')
      || document.querySelector('#lines-panel .row-mark:checked')?.closest('[data-order-color]')
      || document.querySelector('#lines-panel [data-order-color]');
    const rgb = row?.getAttribute('data-order-color') || '';
    return /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(rgb) ? `rgb(${rgb})` : '';
  };

  const start = (source, xhr) => {
    if (xhr) activeRequests.add(xhr);
    if (activeRequests.size !== 1) return;
    progress = 7;
    const color = orderColor(source);
    bar.style.setProperty('--request-color', color || 'var(--accent)');
    clearTimeout(timer);
    timer = setTimeout(() => {
      bar.dataset.active = 'true';
      fill.style.width = `${progress}%`;
      timer = setInterval(() => {
        progress += (92 - progress) * 0.12;
        fill.style.width = `${progress}%`;
      }, 180);
    }, 120);
  };

  const finish = (xhr) => {
    if (!xhr || !activeRequests.delete(xhr) || activeRequests.size) return;
    clearTimeout(timer);
    clearInterval(timer);
    if (bar.dataset.active !== 'true') return;
    fill.style.width = '100%';
    setTimeout(() => {
      bar.dataset.active = 'false';
      fill.style.width = '0';
    }, 180);
  };

  document.body.addEventListener('htmx:beforeRequest', (event) => start(event.detail?.elt, event.detail?.xhr));
  document.body.addEventListener('htmx:afterRequest', (event) => finish(event.detail?.xhr));
  document.body.addEventListener('htmx:sendError', (event) => finish(event.detail?.xhr));
  document.body.addEventListener('htmx:responseError', (event) => finish(event.detail?.xhr));

  document.body.addEventListener('vitauto:notify', (event) => {
    const payload = event.detail || {};
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.append(document.createTextNode(String(payload.message || 'Операция выполнена.')));
    for (const item of Array.isArray(payload.links) ? payload.links : []) {
      try {
        const href = new URL(item.href, location.href);
        if (href.origin !== location.origin) continue;
        const link = document.createElement('a');
        link.href = href.href;
        link.textContent = String(item.label || 'Открыть');
        toast.append(link);
      } catch { /* Некорректную ссылку не показываем. */ }
    }
    document.querySelector('.toast')?.remove();
    document.body.append(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.remove(), 5000);
  });
})();
