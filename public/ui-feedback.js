(() => {
  const bar = document.getElementById('request-progress');
  if (!bar) return;
  const fill = bar.firstElementChild;
  const activeRequests = new Set();
  let timer;
  let motion;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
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
    if (!xhr || activeRequests.has(xhr)) return;
    activeRequests.add(xhr);
    if (activeRequests.size !== 1) return;
    clearTimeout(timer);
    const visible = bar.dataset.active === 'true';
    motion?.cancel();
    fill.style.transform = 'scaleX(.04)';
    bar.style.setProperty('--request-color', orderColor(source) || 'var(--accent)');
    timer = setTimeout(() => {
      bar.dataset.active = 'true';
      if (reduced.matches) {
        fill.style.transform = 'scaleX(.5)';
        return;
      }
      motion = fill.animate([
        { transform:'scaleX(.04)' }, { transform:'scaleX(.94)' }
      ], {duration:9000, easing:'cubic-bezier(.08,.55,.24,1)', fill:'forwards'});
    }, visible ? 0 : 80);
  };

  const finish = (xhr) => {
    if (!xhr || !activeRequests.delete(xhr) || activeRequests.size) return;
    clearTimeout(timer);
    if (bar.dataset.active !== 'true') return;
    const from = getComputedStyle(fill).transform;
    motion?.cancel();
    fill.style.transform = 'scaleX(1)';
    if (!reduced.matches) motion = fill.animate([{transform:from},{transform:'scaleX(1)'}],
      {duration:160, easing:'ease-out'});
    timer = setTimeout(() => { bar.dataset.active = 'false'; }, 170);
  };

  document.body.addEventListener('htmx:beforeRequest', (event) => start(event.detail?.elt, event.detail?.xhr));
  document.body.addEventListener('htmx:afterRequest', (event) => finish(event.detail?.xhr));
  document.body.addEventListener('htmx:sendError', (event) => finish(event.detail?.xhr));
  document.body.addEventListener('htmx:sendAbort', (event) => finish(event.detail?.xhr));
  document.body.addEventListener('htmx:timeout', (event) => finish(event.detail?.xhr));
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
