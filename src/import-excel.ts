import { read, utils, write } from '@e965/xlsx';
import { COLUMNS, parseCells, parsePasted, templateText } from './import-template.ts';

export function excelTemplate() {
  const book = utils.book_new();
  const examples = parsePasted(templateText()).rows.map(r =>
    [r.name, r.article, Number(r.quantity), r.unit, r.plate, r.urgent ? 'да' : '', r.base, r.clientNumber]);
  const sheet = utils.aoa_to_sheet([[...COLUMNS], ...examples]);
  sheet['!cols'] = [36,22,12,10,18,14,24,18].map(wch => ({wch}));
  utils.book_append_sheet(book, sheet, 'Заявка');
  return new Uint8Array(write(book, {type:'array',bookType:'xlsx'}));
}

const fail = (message: string) => ({rows: [], errors: [message]});

export async function readOrder(file: File | string | undefined, text: string) {
  const result = await parseOrder(file, text);
  if (result.rows.length > 500) return fail('В одном заказе допускается до 500 строк.');
  return result;
}

async function parseOrder(file: File | string | undefined, text: string) {
  if (!(file instanceof File) || !file.name) return parsePasted(text);
  if (text.trim()) return fail('Выберите один источник. Очистите текст или уберите файл.');
  if (file.size > 5 * 1024 * 1024) return fail('Размер файла превышает 5 МБ.');
  if (!file.size) return fail('Файл пуст.');
  if (/\.csv$/i.test(file.name)) return parsePasted(await file.text());
  if (!/\.xlsx?$/i.test(file.name)) return fail('Выберите файл Excel (.xlsx, .xls) или CSV.');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b || bytes[0] === 0xd0 && bytes[1] === 0xcf))
      return fail('Файл не является книгой Excel.');
    const book = read(bytes, {type:'array', sheets:0, sheetRows:502, cellFormula:false, cellHTML:false});
    const sheet = book.Sheets[book.SheetNames[0]!];
    if (!sheet?.['!ref']) return fail('Первый лист книги пуст.');
    const range = utils.decode_range(sheet['!fullref'] || sheet['!ref']);
    if (range.e.r >= 501 || range.e.c >= 100) return fail('Оставьте на первом листе до 500 деталей и до 100 столбцов.');
    const rows: string[][] = [];
    for (let r = 0; r <= range.e.r; r++) {
      const row: string[] = [];
      for (let c = 0; c <= range.e.c; c++) {
        const cell = sheet[utils.encode_cell({r,c})];
        if (cell?.t === 'e') return fail('Ошибка Excel в ячейке '+utils.encode_cell({r,c})+'.');
        row.push(cell ? utils.format_cell(cell).trim() : '');
      }
      rows.push(row);
    }
    const start = rows.findIndex(row => row.some(Boolean));
    return start < 0 ? fail('Первый лист книги пуст.') : parseCells(rows.slice(start), (r,c) => {
      const cell = sheet[utils.encode_cell({r:r + start,c})];
      return cell?.t === 'n' ? cell.v : undefined;
    });
  } catch {
    return fail('Не удалось прочитать книгу. Проверьте формат файла и защиту паролем.');
  }
}
