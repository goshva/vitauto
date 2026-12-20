import { Problem } from '../problem.ts';

// Доменный слой НЕ зависит от HTTP: вместо Hono `Context` проверка принимает
// уже разрешённый актёр (§2.4). Актёра достаёт инфраструктурный слой (`auth.ts`).

// Права ПО АВТОРУ документа (ФТ v2 п. 20).
//
// Отдельно от `auth.ts`, и не только потому, что там упёрлись в предел экспортов.
// Вопросы разные: `auth.ts` отвечает «что можно роли», а здесь — «можно ли трогать
// ЭТОТ документ». Менеджер менеджеру не указ, но чужой документ он не правит.

export type Actor = { userId: string | null; role: string | null };

/**
 * Права ПО АВТОРУ документа (ФТ v2 п. 20).
 *
 * ФТ: «„Изменение“ — только автор документа, „Просмотр“ — по профилю доступа.
 * Администратор — полный доступ». Роль здесь ни при чём: менеджер менеджеру не
 * указ, но чужой документ он не правит.
 *
 * Домен не видит HTTP: актёр приходит уже разрешённым (см. `actorOf` в auth.ts).
 *
 * Возвращает причину отказа или `null`.
 */
export function checkAuthor(actor: Actor, authorId: string | null): Problem | null {
  const { userId, role } = actor;

  // Администратор — полный доступ: так требует ФТ, и так работает демо
  // «один админ делает всё за всех».
  if (role === 'admin') return null;

  if (!authorId && userId) return null; // Для заказов клиента применяется checkOrderAuthor.
  if (!userId) return new Problem(403,'not_author','Не удалось подтвердить автора документа. Обратитесь к администратору.');
  if (userId === authorId) return null;

  return new Problem(403, 'not_author',
    'Изменить документ может только его автор. Посмотреть — можно, изменить — нет.');
}

/**
 * Права ПО АВТОРУ ЗАКАЗА для строки (ФТ v2 п. 20, W1-02).
 *
 * Определяющим для правки позиции считается автор `customer_order`, которому
 * принадлежит строка (`line.customer_order_id`), а не автор самой строки: автор
 * строки отражает происхождение записи (загрузка листа, дозаказ, наряд), а не
 * право распоряжаться коммерческой позицией. Отсутствие связи с заказом не
 * открывает доступ — оно его закрывает (строка ничья, править нечего; только
 * администратор с полным доступом).
 *
 * Читает автора заказа под блокировкой вызывающего (транзакция уже открыта в
 * путях записи). Возвращает причину отказа или `null` (включая «строки нет»).
 */
export async function checkLineOrderAuthor(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null; rows?: { author_id: string | null; order_exists: boolean }[] }> },
  actor: Actor,
  lineId: string,
): Promise<Problem | null> {
  const r = await client.query(
    `select co.author_id, co.id is not null as order_exists
       from line l left join customer_order co on co.id = l.customer_order_id and co.deleted_at is null
      where l.id = $1 and not l.deleted`,
    [lineId],
  );
  const rows = (r as unknown as { rows: { author_id: string | null; order_exists: boolean }[] }).rows;
  if (r.rowCount === 0) return null; // строки нет — 404 решит вызывающий
  const row = rows?.[0];
  if (!row) return new Problem(404,'not_found','Строка не найдена.');
  if (!row.order_exists) {
    // Строка без заказа: коммерческой правке не на что опереться. Право имеет
    // только администратор (полный доступ); остальным — отказ с причиной.
    if (actor.role === 'admin') return null;
    return new Problem(403, 'not_author',
      'Строка не связана с заказом: править её может только администратор.');
  }
  return checkOrderAuthor(actor,row.author_id);
}

export function checkOrderAuthor(actor:Actor,authorId:string|null) {
  if(actor.role!=='admin' && !authorId)
    return new Problem(403,'not_author','У заказа нет автора. Обратитесь к администратору.');
  return checkAuthor(actor,authorId);
}
