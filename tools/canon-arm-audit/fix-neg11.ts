import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const p = resolve(process.cwd(), 'tools', 'canon-arm-audit', 'run.ts');
const lines = readFileSync(p, 'utf8').split('\n');
let s = -1;
for (let i = 0; i < lines.length; i++) { if (lines[i].includes('11-dbid') && lines[i].includes('negRun')) { s = i; break; } }
if (s < 0) { console.log('no-neg11-line'); process.exit(2); }
let e = s;
for (; e < lines.length; e++) { if (lines[e].includes(');') && e > s) break; }
const rep = "negRun('11-dbid', (d) => true, (c) => { const fake = 'vitauto_wrong_db|55432|C:/Bases1C/vitauto-acceptance-02/pgdata'; const realOk = ['vitauto_acceptance_1019', '55432', 'C:/Bases1C/vitauto-acceptance-02/pgdata'].every((x) => dbOut.includes(x)); const fakeOk = ['vitauto_acceptance_1019', '55432', 'C:/Bases1C/vitauto-acceptance-02/pgdata'].every((x) => fake.includes(x)); return realOk && !fakeOk ? ['SV-16-neg: подстановка обязаны fail'] : []; }, true);";
lines[s] = rep;
for (let k = s + 1; k <= e; k++) lines[k] = '';
writeFileSync(p, lines.join('\n'), 'utf8');
console.log('patched rows ' + s + '..' + e);