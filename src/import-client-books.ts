import {z} from 'zod';
import {parseCells,type ParseResult} from './import-template.ts';

const key=(s:string)=>s.toLowerCase().replace(/[\s.\-]/g,'');
const empty=(message:string):ParseResult=>({rows:[],errors:[message]});

export function clientBook(rows:string[][], numeric:(r:number,c:number)=>number|undefined):ParseResult|undefined {
  const h=rows.slice(0,12).findIndex(row=>{
    const names=row.map(key);
    return ['наименование','артикул','колво'].every(n=>names.includes(n));
  });
  if (h<0) return;
  const headers=rows[h]!.map(key);
  const col=(s:string)=>headers.indexOf(s);
  const registry=col('номерзаказа')>=0 && col('датазаказа')>=0;
  const titled=col('автомобиль')>=0 && col('ссылканатовар')>=0;
  const simple=col('№№')>=0;
  if (!registry && !titled && !simple) return;

  const heading=titled ? rows.slice(0,h).flat().filter(Boolean).join(' ') : '';
  const info=heading.match(/№\s*(\S+)\s+от\s+(\d{1,2}\.\d{1,2}\.\d{4})/i);
  if (heading && !info) return empty('Проверьте номер и дату над таблицей заявки.');
  const dates=new Set<string>(), numbers=new Set<string>();
  const comments=new Map<number,string>();
  const data:string[][]=Array.from({length:h+1},()=>[]);
  data[0]=['Наименование','Артикул','Кол-во','Ед. изм.','ГРЗ','Срочность','Территория','Номер заказа'];
  for (let i=h+1;i<rows.length;i++) {
    const row=rows[i]!;
    if (!row.some(Boolean)) continue;
    if (simple && row.every((v,j)=>!v || (j===col('№№') && /^\d+$/.test(v)))) continue;
    const get=(name:string)=>row[col(name)] || '';
    const number=info?.[1] || get('номерзаказа');
    if (number) numbers.add(number);
    const date=info?.[2] || get('датазаказа');
    if (date) {
      const match=date.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      const iso=match ? [match[3],match[2]!.padStart(2,'0'),match[1]!.padStart(2,'0')].join('-') : date;
      if (!z.iso.date().safeParse(iso).success || iso.startsWith('0000-')) return empty('Проверьте дату заказа в строке '+(i+1)+'.');
      dates.add(iso);
    }
    const qty=get('колво');
    const parts=qty.match(/^([\d\s.,]+?)\s*([а-яёa-z]+\.?)$/i);
    const article=get('артикул');
    const raw=numeric(i,col('артикул'));
    const code=get('кодavtoall');
    const link=get('ссылканатовар') || (simple && !headers[col('колво')+1] ? row[col('колво')+1] : '');
    const comment=[get('комментарий'),get('примечание'),link,code && 'Код AvtoALL '+code].filter(Boolean).join('\n');
    if (comment) comments.set(i+1,comment);
    data[i]=[get('наименование'),raw!==undefined && /^\d{1,3}(,\d{3})+$/.test(article) ? String(raw) : article,
      parts?.[1] || qty,get('едизм') || parts?.[2] || 'шт',get('госномер') || get('автомобиль'),
      get('срочность'),get('закрепление'),number];
  }
  if (dates.size>1 || numbers.size>1) return empty('В файле разные даты или номера заказов. Загрузите каждый заказ отдельно.');
  const result=parseCells(Array.from(data,row=>row || []),(r,c)=>c===2 ? numeric(r,col('колво')) : undefined);
  for (const row of result.rows) {
    row.clientNumber ||= [...numbers][0] || null;
    row.comment=comments.get(row.line);
  }
  return {...result,format:registry?'Реестр заказчика':titled?'Заявка с заголовком':'Краткая заявка',date:[...dates][0],heading};
}
