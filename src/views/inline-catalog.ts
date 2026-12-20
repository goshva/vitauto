import { processById } from '../domain/process-map.ts';
import { esc } from './html.ts';

export function inlineCatalog(r: Record<string, unknown>, role: string) {
  if (!['admin','manager'].includes(role) || r.operation !== 'sale' || r.status !== 'new' ||
      !r.processId || !processById(String(r.processId))?.steps.some(s => s.n === r.processStep && s.nodes.includes('M2'))) return '';
  const fact = [r.factArticle, r.factName].filter(Boolean).join(' · ');
  if (r.nomenclature) {
    const ours = [r.nomenclatureArticle,r.nomenclature].filter(Boolean).join(' · ');
    return ` <span class="catalog-linked" title="${esc(fact+' → '+ours)}">ФАКТ · ${esc(fact || '—')}</span> <span class="catalog-linked" title="${esc(ours)}">→ ${esc(ours)}</span>`;
  }
  return ` <button class="catalog-picker" type="button" aria-expanded="false" aria-haspopup="dialog"
    data-id="${esc(r.id)}" data-version="${esc(r.version)}" data-order="${esc(r.internalOrderNumber)}"
    data-group="${esc(r.orderGroup || r.id)}"
    data-query="${esc(r.factArticle || r.factName)}" data-name="${esc(r.factName || '')}" data-fact="${esc(fact)}" title="${esc(fact)}">Подобрать · ${esc(fact || 'Номенклатура')} ▾</button>
    <span class="catalog-linked catalog-source" title="${esc(fact)}">${esc(fact)}</span>`;
}
