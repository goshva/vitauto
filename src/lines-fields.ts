import { createRoute, z } from '@hono/zod-openapi';
import { createApi } from './api.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { uuid } from './domain/uuid.ts';
import { deniedColumn } from './domain/columns.ts';
import { roleOf } from './auth.ts';
import { changeLineField } from './line-field-edit.ts';

export const fields = createApi();

export interface CurrentLine {
  version: number;
  status: string;
  signed: boolean;
}

/** Текущая версия и статус строки, либо 404. */
export async function loadLine(id: string): Promise<CurrentLine> {
  const r = await pool.query<{ version: string; status: string; signed_original: boolean }>(
    `select version::text, status, coalesce(signed_original, false) as signed_original
       from line where id = $1 and not deleted`,
    [id],
  );
  if (r.rowCount === 0) throw new Problem(404, 'not_found', `Строка ${id} не найдена`);
  const row = r.rows[0]!;
  return { version: Number(row.version), status: row.status, signed: row.signed_original };
}

const PatchBody = z.object({
  confirmed: z.boolean().optional().describe('Для администратора обязательны confirmed=true и If-Match текущей версии'),
  field: z.string().min(1).describe('Имя колонки, например quantity или sale_price'),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
});

const patchRoute = createRoute({
  method: 'patch',
  path: '/lines/{id}',
  tags: ['lines'],
  summary: 'Изменить поле строки (If-Match: версия)',
  request: {
    params: z.object({ id: uuid }),
    headers: z.object({ 'if-match': z.string().optional() }),
    body: { content: { 'application/json': { schema: PatchBody } } },
  },
  responses: {
    200: { description: 'Строка изменена', content: { 'application/json': { schema: z.object({ version: z.number() }) } } },
    400: { description: 'Поле не редактируется' },
    404: { description: 'Строка не найдена' },
    409: { description: 'Конфликт версий или нет подтверждения' },
    428: { description: 'Не указана версия строки' },
  },
});

fields.openapi(patchRoute, async (c) => {
  const { id } = c.req.valid('param');
  const { field, value, confirmed } = c.req.valid('json');
  const denied = deniedColumn(roleOf(c), field);
  if (denied) return problemResponse(c, new Problem(403, 'forbidden', denied, field));
  const result = await changeLineField(c, id, field, value, c.req.valid('header')['if-match'], confirmed === true);
  return c.json(result, 200);
});
