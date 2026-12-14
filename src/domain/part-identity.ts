interface Part {
  nomenclature?: string | null;
  nomenclatureArticle?: string | null;
  factName?: string | null;
  factArticle?: string | null;
}

// Сопоставление не меняет исходную заявку. Для старых строк без ФАКТ
// используем справочник. Единица и количество остаются из операции.
export function partIdentity(row:Part, client:boolean) {
  const name=row.factName?.trim(), article=row.factArticle?.trim();
  return {
    name: client ? name || row.nomenclature : row.nomenclature || name,
    article: client ? article || row.nomenclatureArticle : row.nomenclatureArticle || article,
  };
}
