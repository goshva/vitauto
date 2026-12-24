import { readFileSync, writeFileSync } from 'node:fs';
const files = [
  'db/migrations/0006_line_view.sql',
  'db/migrations/0020_loud_shotgun.sql',
  'db/migrations/0042_line_mix.sql',
  'db/migrations/0046_line_service_names.sql',
  'db/migrations/0051_line_document_dates.sql',
];
const attrKinds = ['brand', 'model', 'aggregate', 'plate', 'chassis', 'vin', 'engine'];
let total = 0;
for (const p of files) {
  let s = readFileSync(p, 'utf8');
  let count = 0;
  for (const kind of attrKinds) {
    const variants = [
      [`ca.car_id = sh.car_id AND ca.attr_kind = '${kind}'`, `ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = '${kind}'`],
      [`((ca.car_id = sh.car_id) AND (ca.attr_kind = '${kind}'::text))`, `(ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = '${kind}'::text)`],
      [`(ca.car_id = sh.car_id AND ca.attr_kind = '${kind}'::text)`, `(ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = '${kind}'::text)`],
    ];
    for (const [old, nw] of variants) {
      if (s.includes(old)) { s = s.split(old).join(nw); count++; }
    }
  }
  writeFileSync(p, s);
  console.log(p, 'replaced', count);
  total += count;
}
console.log('total', total);