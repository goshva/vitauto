export interface ClientLike { query: (sql: string, values?: any[]) => Promise<{ rows?: Array<Record<string, unknown>> }>; }

export interface PresenceScan {
  linePresent: Set<string>; lineSame: Set<string>;
  orderPresent: Set<string>; orderSame: Set<string>;
  factPresent: Set<string>; factSame: Set<string>;
  markPresent: Set<string>;
  nomenclaturePresent: Set<string>; nomenclatureSame: Set<string>;
  skipIdentical: Set<string>; conflicts: Set<string>; conflictPartial: Set<string>;
  // Stage B.1: классификация по table + primary_key (id); factSame — полное сравнение содержимого line_fact.
  tablePresent: Map<string, Set<string>>;
  tableSame: Map<string, Set<string>>;
}