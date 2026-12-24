(() => {
  const form = document.getElementById('picking-confirm');
  const check = form.querySelector('input');
  const button = form.querySelector('button');
  const status = form.querySelector('[role=status]');
  const sync = () => {
    button.disabled = !check.checked;
    button.title = check.checked ? 'К цели' : 'Подтвердите сверку товара и количества';
  };
  check.onchange = sync;
  sync();
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled || !check.checked) return;
    button.disabled = check.disabled = true;
    const {line:id,version,process,step} = form.dataset;
    try {
      const response = await fetch('/lines/step', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({dir:'next',confirmed:true,line:{id,version:Number(version),process,step:Number(step)}})
      });
      if (!response.ok) throw Error((await response.json()).message || 'Обновите задание и повторите проверку.');
      location.reload();
    } catch (error) {
      status.textContent = error.message;
      check.disabled = check.checked = false;
      sync();
    }
  };
})();
