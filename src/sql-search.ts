// При локали C lower() не меняет регистр кириллицы.
export function folded(column: string): string {
  return "translate(lower(" + column + "),'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')";
}
