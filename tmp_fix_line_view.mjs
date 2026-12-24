import { readFileSync, writeFileSync } from 'node:fs';
const p = 'db/migrations/0053_line_movements.sql';
let s = readFileSync(p, 'utf8');

const attrKinds = ['brand', 'model', 'aggregate', 'plate', 'chassis', 'vin', 'engine'];
let count = 0;
for (const kind of attrKinds) {
  const old1 = `((ca.car_id = sh.car_id) AND (ca.attr_kind = '${kind}'::text))`;
  const new1 = `(ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = '${kind}'::text)`;
  if (s.includes(old1)) { s = s.split(old1).join(new1); count++; }
  const old2 = `(ca.car_id = sh.car_id AND ca.attr_kind = '${kind}'::text)`;
  const new2 = `(ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = '${kind}'::text)`;
  if (s.includes(old2)) { s = s.split(old2).join(new2); count++; }
  // вариант из 0051: ca.car_id = sh.car_id AND ca.attr_kind = 'brand'::text (без скобок)
  const old3 = `ca.car_id = sh.car_id AND ca.attr_kind = '${kind}'::text`;
  const new3 = `ca.car_id = coalesce(l.car_id, sh.car_id) AND ca.attr_kind = '${kind}'::text`;
  if (s.includes(old3)) { s = s.split(old3).join(new3); count++; }
}
writeFileSync(p, s);
console.log('replaced occurrences:', count);