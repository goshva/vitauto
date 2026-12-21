import { processById, ROLE_TITLES } from './domain/process-map.ts';
import { roleWork,type Work,type staff } from './process-load.ts';

export const labels={ready:'К выполнению',blocked:'Заблокировано',waiting:'В ожидании'};
type Kind=keyof typeof labels|'active'|'all';
type Role=typeof staff[number];

export function queueLink(rows:Work[],process:string,step:number,kind:Kind,role:Role='admin',status?:string) {
  const view=rows.some(l=>l.operation==='sale')?'sales':'purchases';
  return '/lines?queue='+[process,step,kind,role].join('.')+'&amp;tasks=all&amp;view='+view+
    (status?'&amp;status='+encodeURIComponent(status):'');
}

export function queueFilter(value:string) {
  const [id,n,kind,role]=value.split('.') as [string,string,Kind,Role];
  const process=processById(id);
  const name=[process?.title ?? 'Все процессы',Number(n)?'Шаг '+n:'',
    kind==='active'?'В работе':kind==='all'?'Все строки':labels[kind],
    role==='admin'?'':ROLE_TITLES[role==='mechanic'?'chief_mechanic':role]].filter(Boolean).join(' · ');
  const matches=(l:Work)=>(id==='all'||(id==='none'?!l.process:l.process===id)) &&
    (!Number(n)||l.step===Number(n)) && l.roles.includes(role) &&
    (kind==='all'||(kind==='active'?l.kind!=='done':roleWork(l,role).kind===kind));
  return {name,matches};
}
