(() => {
  const card = document.querySelector('.po-card');
  const dialog = card.querySelector('dialog');
  const error = card.querySelector('[role=alert]');
  const apply = dialog.querySelector('[data-apply]');
  const back = dialog.querySelector('[data-back]');
  let action;
  back.onclick = () => dialog.close();
  dialog.oncancel = e => { if (apply.disabled) e.preventDefault(); };
  for (const button of card.querySelectorAll('[data-po-action]')) {
    button.onclick = () => {
      action = button.dataset.poAction;
      dialog.querySelector('h2').textContent = button.textContent+' '+card.querySelector('h1').firstChild.textContent.trim()+'?';
      dialog.querySelector('p').textContent = button.dataset.effect+' Изменение будет записано в журнал.';
      apply.textContent = button.textContent;
      dialog.showModal();
    };
  }
  apply.onclick = async () => {
    apply.disabled = back.disabled = true;
    try {
      const res = await fetch('/supplier-orders/'+card.dataset.order+'/'+action,{
        method:'POST',headers:{'If-Match':card.dataset.version}
      });
      if (!res.ok) throw Error((await res.json()).message || 'Не удалось изменить заказ.');
      location.reload();
    } catch (e) {
      dialog.close();
      error.hidden = false;
      error.textContent = e.message;
      apply.disabled = back.disabled = false;
    }
  };
})();
