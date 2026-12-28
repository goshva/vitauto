// Условия серверных форм остаются в GET-параметрах. Локальный отбор применяется
// только к уже показанным записям и не меняет выбор строк или суммы документов.
(() => {
  const template = document.getElementById('section-filter-toggle');
  if (!template || !('showPopover' in HTMLElement.prototype)) return;
  if (document.getElementById('lines-filter')) return;
  const forms = [
    '#stock-filters', '#invoice-filters', '[data-testid="audit-filters"]',
    '[data-testid="report-period"]', '[data-testid="find-form"]',
    '.order-controls form', '.oa-orders form', 'form[action="/directories"][method="get"]:not(.vehicle-search)', '.ms-search',
  ];
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const localState = new Map();
  let serial = 0;
  function place(panel) {
    const rect = panel.previousElementSibling.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(rect.left, document.documentElement.clientWidth-panel.offsetWidth-8))+'px';
    const below = innerHeight-rect.bottom-12;
    const above = rect.top-12;
    const up = below < panel.scrollHeight && above > below;
    panel.style.maxHeight = Math.min(innerHeight*.75, Math.max(150,up ? above : below))+'px';
    panel.style.top = Math.max(8,up ? rect.top-panel.offsetHeight-5 : rect.bottom+5)+'px';
  }
  function enhance(form, local) {
    if (form.closest('.section-filters')) return;
    const bar = node('div', '', 'section-filters');
    const toggle = template.content.firstElementChild.cloneNode(true);
    const popup = node('div', '', 'filter-popup');
    const chips = node('div', '', 'filter-chips');
    popup.id = 'section-filter-'+(++serial);
    popup.popover = 'auto';
    toggle.setAttribute('popovertarget', popup.id);
    form.before(bar);
    bar.append(toggle,popup,chips);
    popup.append(form);
    const fields = [...form.querySelectorAll('input[name]:not([type=hidden]), select[name]')];
    const defaults = {size:'50',sort:form.id==='stock-filters' ? 'onHand' : 'date'};
    const labels = new Map();
    for (const field of fields) {
      let label = field.closest('label');
      if (!label) {
        label = node('label',field.getAttribute('aria-label') || field.placeholder || field.name);
        field.before(label);
        label.append(field);
      }
      labels.set(field,label.querySelector('span')?.textContent || label.firstChild.textContent.trim());
    }
    if (form.id==='invoice-filters') {
      const {on,from,to}=form.elements;
      form.addEventListener('input',({target})=>{
        if (target===on && on.value) from.value=to.value='';
        if ((target===from || target===to) && target.value) on.value='';
        to.setCustomValidity(from.value && to.value && from.value>to.value ?
          'Дата окончания должна быть не раньше даты начала.' : '');
      });
    }
    const values = () => fields.map(f=>f.value);
    let applied = values();
    const restore = () => fields.forEach((f,i)=>{f.value=applied[i]; f.setCustomValidity('');});
    const actions = node('div','','section-filter-actions');
    const submit = form.querySelector('button');
    const reset = form.querySelector('a') || node('button','Сбросить все');
    if (reset.tagName==='BUTTON') reset.type='button';
    actions.append(submit,reset);
    form.append(actions);
    for (const info of form.querySelectorAll('[data-testid="audit-count"],[data-testid="find-count"],.filters-actions .filters-actions')) bar.append(info);
    const result = node('span','','hint');
    result.setAttribute('role','status');
    if (local) {
      bar.append(result);
      form.prepend(node('small','По загруженным записям'));
      form.addEventListener('submit', event=>{
        event.preventDefault();
        applied = values();
        localState.set(local.key,Object.fromEntries(new FormData(form)));
        popup.hidePopover();
        render();
      });
    }
    function remove(field) {
      restore();
      for (const f of fields) if (!field || f===field) f.value=defaults[f.name] ?? '';
      form.requestSubmit();
    }
    if (reset.tagName==='BUTTON') reset.onclick = ()=>remove();
    function render() {
      chips.replaceChildren();
      const active = fields.filter(f=>f.value && f.value!==defaults[f.name]);
      toggle.querySelector('span').textContent = active.length ? '· '+active.length : '';
      for (const f of active) {
        const value = f.type==='date' ? f.value.split('-').reverse().join('.') : f.selectedOptions?.[0]?.textContent || f.value;
        const text = labels.get(f)+' · '+value;
        const chip = node('button',text+' ×','filter-chip');
        chip.type='button';
        chip.title=text;
        chip.setAttribute('aria-label','Снять фильтр '+text);
        chip.onclick=()=>remove(f);
        chips.append(chip);
      }
      if (active.length) {
        const clear = node('button','Сбросить все','section-clear');
        clear.type='button';
        clear.onclick=()=>remove();
        chips.append(clear);
      }
      if (local) result.textContent = local.apply(active);
    }
    popup.addEventListener('beforetoggle',event=>{
      if (event.newState==='open') restore();
    });
    popup.addEventListener('toggle',()=>{
      if (!popup.matches(':popover-open')) return;
      place(popup);
      fields[0]?.focus({preventScroll:true});
    });
    render();
  }

  function listFilter(key, before, rows, columns) {
    if (!rows.length || before.dataset.filtered) return;
    before.dataset.filtered='true';
    const form = node('form');
    const saved = localState.get(key);
    const data = rows.map(row=>columns.map(c=>c.read(row).trim().replace(/\s+/g,' ')));
    const groups = new Map(rows.map(row=>row.closest('.md-group')).filter(Boolean).map(group=>[group,group.open]));
    columns.forEach(({title,choice},i)=>{
      const input = node(choice?'select':'input');
      input.name = 'column'+i;
      if (choice) {
        input.add(new Option('Все',''));
        const options = new Set(data.map(row=>row[i]).filter(Boolean));
        if (saved?.[input.name]) options.add(saved[input.name]);
        for (const v of [...options].sort()) input.add(new Option(v,v));
      } else input.type='search';
      input.value = saved?.[input.name] || '';
      const label = node('label',title);
      label.append(input);
      form.append(label);
    });
    form.append(node('button','Применить'));
    before.before(form);
    enhance(form,{key,apply(active){
      let count=0;
      rows.forEach((row,n)=>{
        const match=active.every(f=>{
          const i=Number(f.name.slice(6));
          return columns[i].choice ? data[n][i]===f.value :
            data[n][i].toLowerCase().includes(f.value.trim().toLowerCase());
        });
        row.classList.toggle('section-filter-hidden',!match);
        if (match) count++;
      });
      for (const [group,open] of groups) {
        const found = group.querySelector(':scope > :is(.md-task,.md-orders):not(.section-filter-hidden)');
        group.classList.toggle('section-filter-hidden',!found);
        group.open = active.length ? !!found : open;
      }
      return active.length ? 'Показано '+count+' из '+rows.length : '';
    }});
  }
  function init() {
    document.querySelectorAll(forms.join(',')).forEach(form=>enhance(form));
    for (const [selector,indices,choice] of [
      ['[data-testid="documents-table"]',[0,1,2],2],
      ['.supply-scroll table',[1,2,3,8],3],
      ['table.unidentified',[0,1]],
    ]) {
      const table=document.querySelector(selector);
      if (!table?.tHead || !table.tBodies.length) continue;
      const before=table.closest('.supply-scroll,.table-wrap') || table;
      listFilter(selector,before,[...table.tBodies[0].rows],indices.map(i=>({
        title:table.tHead.rows[0].cells[i].textContent,choice:i===choice,
        read:row=>row.cells[i]?.textContent || '',
      })));
    }
    const matrix = document.querySelector('.pl-matrix');
    if (matrix) listFilter('processes',matrix.closest('.pl-scroll'),[...matrix.tBodies[0].rows].slice(1),[
      {title:'Процесс',read:row=>row.cells[0].textContent},
      {title:'Активные строки',choice:true,read:row=>row.cells[1].querySelector('a')?'Есть':'Нет'},
    ]);
    const items = document.querySelector('.oa-items');
    if (items) listFilter('positions',items.querySelector('.oa-head'),[...items.querySelectorAll('section[data-line]')],[
      {title:'Наименование',read:row=>row.querySelector('h3').textContent},
      {title:'Артикул, зона или ячейка',read:row=>row.querySelector('small').textContent},
    ]);
    const first = document.querySelector('.md-group');
    if (first) listFilter('tasks',first,[...first.parentElement.querySelectorAll('.md-group > .md-task,.md-group > .md-orders')],[
      {title:'Задача или процесс',read:row=>row.textContent},
      {title:'Группа',choice:true,read:row=>row.parentElement.querySelector('summary').textContent.split(' · ')[0]},
    ]);
  }
  init();
  document.addEventListener('htmx:afterSwap',event=>{
    if (event.detail.elt?.getAttribute('hx-get') !== '/order-actions/due') init();
  });
  const reposition = () => document.querySelectorAll('.section-filters > :popover-open').forEach(place);
  window.addEventListener('resize',reposition);
  window.addEventListener('scroll',reposition,{passive:true});
})();
