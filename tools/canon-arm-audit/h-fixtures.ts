// Фаза H: три синтетических эталонных сценария. НЕ вставляются в БД. Ровно 58 ключей, NULL по умолчанию,
// точечные значения сценария (не выдуманы сверх задания). Ключи = order канона (spec/canon/columns.json).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { REP, SPEC } from './root.ts';

const cols = JSON.parse(readFileSync(resolve(SPEC, 'columns.json'), 'utf8')).columns as any[];
const keys = cols.map((c) => c.id);
if (keys.length !== 58) { console.error('fixture: canon rows != 58'); process.exit(2); }
const mk = () => Object.fromEntries(keys.map((k) => [k, null]));

const s1: any = mk();
s1.order_client_number = 'ЗК-0141'; s1.customer = 'ООО «СтройТранс»'; s1.name = 'Фонарь задний КАМАЗ'; s1.qty = '1';
s1.stock_qty = '12'; s1.reserve_qty = '1'; s1.line_status = 'reserve'; s1.price = '1164.49'; s1.rrc = '2048.00';
s1.coefficient = '1.15'; s1.extra_field_1 = '2355.20'; s1.supplier = 'АЛЬЯНС'; s1.comment = 'Сценарий 1: стандартная позиция в наличии (58 ключей, прочие NULL)';

const s2: any = mk();
s2.order_client_number = 'ЗК-0142'; s2.customer = 'Частный клиент'; s2.name_fact = 'Шкив ГАЗ-3302 Бизнес дв. УМЗ-4216';
s2.article_fact = '4216.1005074'; s2.qty_fact = '1'; s2.line_status = 'new'; s2.urgency_fact = 'срочно';
s2.comment = 'Сценарий 2: неопознанная позиция (name/nomenclature NULL — подмена NULL запрещена)';

const s3: any = mk();
s3.order_client_number = 'ЗК-0145'; s3.order_internal_number = 'КЛ-778'; s3.line_status = 'shipped'; s3.shipment_date = '06.02.2026';
s3.shipment_number = '145'; s3.name = 'Крышка КАМАЗ редуктора среднего моста'; s3.price = '2417.43'; s3.rrc = '4800.00';
s3.coefficient = '1.15'; s3.extra_field_1 = '5520.00'; s3.qty_norm_hours_client = '2.50'; s3.extra_field_2 = '13800.00';
s3.doc_signed_original = false; s3.comment = 'Сценарий 3: закрытая и отгруженная позиция (исходная точка: оригинал НЕ подписан)';

const write = (p: string, sc: any, n: number) => {
  const obj = { scenario: n, canonical_keys: keys.length, null_is_intentional: 'отсутствующие значения = NULL, не выдуманы', values: sc };
  writeFileSync(resolve(REP, 'fixtures', p), JSON.stringify(obj, null, 0), 'utf8');
};
write('admin-in-stock.json', s1, 1);
write('admin-unidentified.json', s2, 2);
write('admin-shipped.json', s3, 3);

let bad = 0;
for (const sc of [s1, s2, s3]) if (Object.keys(sc).length !== 58 || Object.keys(sc).some((k) => !keys.includes(k))) bad++;
console.log('FIXTURES scenarios=3 keys_each=' + [s1, s2, s3].map((s) => Object.keys(s).length).join(',') + ' bad=' + bad);
process.exit(bad ? 1 : 0);