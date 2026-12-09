export interface ClientLike { query: (sql: string, values?: any[]) => Promise<{ rows?: Array<Record<string, unknown>> }>; }

export interface PresenceScan {
  linePresent: Set<string>; lineSame: Set<string>;
  orderPresent: Set<string>; orderSame: Set<string>;
  factPresent: Set<string>; factSame: Set<string>;
  markPresent: Set<string>;
  nomenclaturePresent: Set<string>; nomenclatureSame: Set<string>;
  skipIdentical: Set<string>; conflicts: Set<string>; conflictPartial: Set<string>;
}