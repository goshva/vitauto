(() => {
  const panel=document.querySelector('#payments');
  const buttons=panel.querySelectorAll('[data-period-filter]');
  const bills=panel.querySelectorAll('[data-period]');
  const empty=panel.querySelector('.md-empty');
  function show(key) {
    let count=0;
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.periodFilter===key));
    for (const row of bills) {
      row.hidden=key!=='all' && row.dataset.period!==key;
      if (!row.hidden) count++;
    }
    empty.hidden=count>0;
  }
  const url=new URL(location.href);
  const period=url.searchParams.get('due');
  for (const button of buttons) {
    const key=button.dataset.periodFilter;
    if (key===period) show(key);
    button.onclick=()=>{
      show(key);
      const next=new URL(location.href);
      if (key==='all') next.searchParams.delete('due');
      else next.searchParams.set('due',key);
      history.replaceState(history.state,'',next);
    };
  }
  window.addEventListener('pageshow',event=>{ if (event.persisted) location.reload(); });
})();
