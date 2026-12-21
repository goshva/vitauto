import { PROCESSES } from './process-map.ts';

// Сам по себе статус paid или return не означает, что маршрут пройден.
const terminal=['closed','cancelled','refused'];
const ends=PROCESSES.flatMap(p=>{
  const last=p.steps.at(-1);
  return last?.status && !terminal.includes(last.status)
    ? [{process:p.id,step:last.n,status:last.status}] : [];
});

export function finalLine(status:string,process?:string|null,step?:number|null) {
  return terminal.includes(status) || ends.some(e=>e.process===process && e.step===step && e.status===status);
}

export function finalSql(alias:'l'|'base'='l') {
  return `(${alias}.status in ('closed','cancelled','refused') or coalesce((${ends.map(e=>
    `(${alias}.process_id='${e.process}' and ${alias}.process_step=${e.step} and ${alias}.status='${e.status}')`
  ).join(' or ')||'false'}),false))`;
}
