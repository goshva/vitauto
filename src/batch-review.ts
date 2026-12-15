import { pool } from './db.ts';
import { batchFacts } from './step-evidence.ts';
import { reviewProcess } from './process-review.ts';
import { processById } from './domain/process-map.ts';
import type { MarkedLine } from './views/chain.ts';

export async function checkSelected(lines:MarkedLine[],role:string, individual=false) {
  if (!lines.length) return;
  const facts = new Map((await batchFacts(pool,lines.map(l=>l.id))).map(f=>[f.id,f]));
  const intake = (line:MarkedLine)=>!!line.intake && ['manager','admin'].includes(role);
  for (const line of lines) {
    const reasons:string[]=[];
    line.checks=reasons;
    const info=facts.get(line.id);
    line.intake=info?.intake==='true';
    if (info?.pending==='true') reasons.push('Завершите складское перемещение.');
    if (['closed','cancelled','refused'].includes(line.status)) {
      reasons.push('Работа по строке завершена.');
      continue;
    }
    const step = processById(line.processId??'')?.steps.find(s=>s.n===line.processStep);
    if (!step) { reasons.push('Назначьте процесс в карточке.'); continue; }
    const f=facts.get(line.id);
    if (!f) { reasons.push('Обновите список. Строка недоступна.'); continue; }
    const r=reviewProcess(line.processId!,step.n,line.status,f);
    if (!r.next) { reasons.push('Последний шаг маршрута.'); continue; }
    if (step.nodes.includes('K3') ? role!=='storekeeper' :
        !intake(line) && role!=='admin' && !step.roles.includes(role==='mechanic'?'chief_mechanic':role))
      reasons.push('Ответственный за шаг — '+(step.nodes.includes('K3')?'Кладовщик':r.current?.roles)+'.');
    reasons.push(...r.blocks);
    if (r.reserve) reasons.push('Подтвердите резерв в карточке строки.');
    if (r.blocks.length) continue;
    for (const d of r.docs) if (!d.linked && !step.nodes.some(n=>n==='M9'||n==='K3')) {
      if (!individual && lines.length===1 && !reasons.length) line.attachmentNeeded=true;
      else reasons.push('Нужен документ «'+d.title+'». Свяжите документ или приложите файл отдельно.');
    }
    line.result=r.result;
  }
  if (!individual && new Set(lines.map(l=>l.processId+'/'+l.processStep)).size===1) {
    const mixed = new Set(lines.filter(l=>!l.checks?.length).map(intake)).size>1;
    const different = new Set(lines.filter(l=>!l.checks?.length).map(l=>l.result)).size>1;
    for (const l of lines) {
      if (mixed) l.checks!.push('Заявки с действующим заказом нужно принять отдельно.');
      if (different) l.checks!.push('Документы требуют разных итоговых статусов. Разделите выбор.');
    }
  }
}
