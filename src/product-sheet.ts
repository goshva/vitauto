import * as X from '@e965/xlsx';

export const columns = {
  source_full_name:'Наименование полное',name:'Наименование основное',additional_name:'Наименование доп',
  article:'Артикул',additional_article:'Артикул доп',cross_article:'Артикул кросс',ext_code:'Код поставщика',
  code:'Наш код',unit_id:'Ед. изм',stock_enabled:'Статус использования на складе',divisible:'На развес',
  package_type_id:'Тип упаковки',package_quantity:'Объем упаковки',package_unit_id:'Ед. изм упаковки',
  storage_cell_id:'Место хранения',origin_country:'Страна происхождения',affiliation:'Принадлежность',
  brand_id:'Бренд',applicability_fact:'Применяемость ФАКТ'
};
export type ProductInput = Record<keyof typeof columns,string>;
export class SheetError extends Error {}
const key=(s:string)=>s.toLowerCase().replaceAll('ё','е').replace(/[\s.+]/g,'')
  .replace(/^ариткул$/,'артикул').replace('основние','основное').replace('странпроисхождения','странапроисхождения');
export function template() {
  const b=X.utils.book_new();
  const sheet=X.utils.aoa_to_sheet([Object.values(columns)]);
  sheet['!cols']=Object.values(columns).map(v=>({wch:Math.max(18,v.length+3)}));
  X.utils.book_append_sheet(b,sheet,'Номенклатура');
  return X.write(b,{type:'buffer',bookType:'xlsx'});
}

export async function readProducts(file:File) {
  if (!file.size || file.size>20*1024*1024 || !/\.xlsx?$/i.test(file.name))
    throw new SheetError('Выберите Excel до 20 МБ.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  let book:X.WorkBook;
  try {
    if (bytes[0]!==80 && bytes[0]!==208) throw Error();
    book=X.read(bytes,{type:'array',sheets:0,cellHTML:false,cellFormula:true,sheetRows:10002});
  } catch {throw new SheetError('Не удалось прочитать Excel.');}
  const sheet=book.Sheets[book.SheetNames[0]!];
  if (!sheet?.['!ref']) throw new SheetError('Первый лист пуст.');
  const range=X.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
  if (range.e.r>10000 || range.e.c>100) throw new SheetError('На листе допускается до 10 000 строк данных и 101 столбца.');
  const cell=(r:number,c:number)=>sheet[X.utils.encode_cell({r,c})];
  const header=Array.from({length:range.e.c+1},(_,i)=>key(X.utils.format_cell(cell(0,i)).trim()));
  const positions=Object.entries(columns).map(([field,label])=>{
    const col=header.indexOf(key(label));
    if(col<0 || header.lastIndexOf(key(label))!==col) throw new SheetError('Проверьте заголовок «'+label+'» в первой строке.');
    return {field,col};
  });
  const result=[];
  for(let i=1;i<=range.e.r;i++){
    const issues:string[]=[];
    const values=Object.fromEntries(positions.map(({field,col})=>{
      const c=cell(i,col);
      if(c?.t==='e' || (c?.f && c.v==null && field!=='source_full_name')) issues.push('Ошибка Excel '+X.utils.encode_cell({r:i,c:col}));
      const value=X.utils.format_cell(c).trim();
      if(value.includes('\0') || value.length>2000) issues.push('Проверьте ячейку '+X.utils.encode_cell({r:i,c:col}));
      return [field,value];
    })) as ProductInput;
    if(!issues.length && !Object.values(values).some(Boolean)) continue;
    if(!values.name || !values.article || !values.unit_id) issues.push('Нужны наименование, артикул и единица измерения');
    for(const field of ['stock_enabled','divisible'] as const){
      const value=values[field].toLowerCase();
      if(['1','да','true'].includes(value)) values[field]='true';
      else if(['0','нет','false'].includes(value)) values[field]='false';
      else issues.push(columns[field]+' — укажите 1 или 0');
    }
    const v=values;
    v.package_quantity=v.package_quantity.replace(',','.');
    if(v.divisible==='true'){
      if(!/^\d{1,12}(\.\d{1,3})?$/.test(v.package_quantity) || Number(v.package_quantity)<=0 || !v.package_unit_id)
        issues.push('Нужны положительный объём и единица упаковки');
    } else if(v.package_type_id || v.package_quantity || v.package_unit_id) issues.push('Для упаковки включите «На развес»');
    const full=cell(i,positions[0]!.col)?.f || !v.source_full_name
      ? [v.name,v.additional_name,v.article,v.additional_article,v.package_type_id,v.package_quantity,v.package_unit_id].filter(Boolean).join(' ')
      : v.source_full_name;
    result.push({line:i+1,values,issues,full});
  }
  if(!result.length) throw new SheetError('В файле нет товаров.');
  return result;
}
