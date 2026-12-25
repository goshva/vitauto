import { processById } from '../domain/process-map.ts';
import { esc } from './html.ts';

export function inlineCatalog(r: Record<string, unknown>, role: string) {
  if (!['admin','manager'].includes(role) || r.operation !== 'sale' || r.status !== 'new' ||
      !r.processId || !processById(String(r.processId))?.steps.some(s => s.n === r.processStep && s.nodes.includes('M2'))) return;
  const fact = [r.factArticle, r.factName].filter(Boolean).join(' · ');
  const source = 'ФАКТ · ' + (fact || '—');
  if (r.nomenclature) {
    const ours = r.partFullName || [r.nomenclatureArticle,r.nomenclature].filter(Boolean).join(' · ');
    if (!r.partId || r.partKind!=='good') return {hint:source, picker:''};
    return {hint: source + ' → ' + ours, picker: ` <button type="button" class="catalog-picker catalog-replace"
      aria-expanded="false" aria-haspopup="dialog" data-id="${esc(r.id)}" data-version="${esc(r.version)}"
      data-order="${esc(r.internalOrderNumber)}" data-previous="${esc(r.partId)}" data-linked="${esc(ours)}"
      data-query="${esc(r.nomenclatureArticle || r.nomenclature)}" data-name="${esc(r.factName || '')}"
      data-fact="${esc(fact)}" title="Посмотреть аналоги или переназначить позицию">Аналоги</button>`};
  }
  return {hint: source, picker: ` <button class="catalog-picker" type="button" aria-expanded="false" aria-haspopup="dialog"
    data-id="${esc(r.id)}" data-version="${esc(r.version)}" data-order="${esc(r.internalOrderNumber)}"
    data-group="${esc(r.orderGroup || r.id)}"
    data-query="${esc(r.factArticle || r.factName)}" data-name="${esc(r.factName || '')}" data-fact="${esc(fact)}" title="${esc(source)}" aria-label="Подобрать номенклатуру">▾</button>`};
}
