import { processById } from './process-map.ts';

export function routePercent(id?:string|null, step?:number|null) {
  const total=id && processById(id)?.steps.length;
  if (!total || !step || step<1 || step>total) return 0;
  return total===1 ? 100 : 100*(step-1)/(total-1);
}
