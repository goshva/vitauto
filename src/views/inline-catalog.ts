import { processById } from '../domain/process-map.ts';
import { esc } from './html.ts';

export function inlineCatalog(r: Record<string, unknown>, role: string) {
  if (!['admin','manager'].includes(role) || r.operation !== 'sale' || r.status !== 'new' ||
      !r.processId || !processById(String(r.processId))?.steps.some(s => s.n === r.processStep && s.nodes.includes('M2'))) return '';
  const fact = [r.factArticle, r.factName].filter(Boolean).join(' · ');
  if (r.nomenclature) return ` <span class="catalog-linked" title="${esc(fact)}">✓ ${esc(r.nomenclatureArticle || r.nomenclature)}</span>`;
  return ` <button class="catalog-picker" type="button" aria-expanded="false" aria-haspopup="dialog"
    data-id="${esc(r.id)}" data-version="${esc(r.version)}" data-order="${esc(r.internalOrderNumber)}"
    data-query="${esc(r.factArticle || r.factName)}" data-fact="${esc(fact)}" title="${esc(fact)}">Подобрать · ${esc(fact || 'Номенклатура')} ▾</button>`;
}
