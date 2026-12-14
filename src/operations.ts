import { createRoute, z } from '@hono/zod-openapi';
import { createApi } from './api.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { uuid } from './domain/uuid.ts';
import { runSalesJob } from './sales-job.ts';

export const operations = createApi();

const CELL_MISSING = new Problem(400, 'bad_request', 'Ячейка не найдена', 'cellId');

// --- K2: размещение строки в ячейку ---------------------------------------------------

const cellRoute = createRoute({
  method: 'post',
  path: '/lines/{id}/cell',
  tags: ['warehouse'],
  summary: 'Разместить строку в ячейке (K2)',
  request: {
    params: z.object({ id: uuid }),
    body: { content: { 'application/json': { schema: z.object({ cellId: uuid }) } } },
  },
  responses: {
    200: { description: 'Размещено', content: { 'application/json': { schema: z.object({
      id: uuid, cell: z.string().nullable(), version: z.number(),
    }) } } },
    400: { description: 'Ячейка не найдена или заблокирована' },
    404: { description: 'Строка не найдена' },
  },
});

operations.openapi(cellRoute, async (c) => {
  const { id } = c.req.valid('param');
  const { cellId } = c.req.valid('json');

  const cell = await pool.query<{ code: string; blocked: boolean }>(
    `select code, blocked from storage_cell where id = $1 and deleted_at is null and not inactive`,
    [cellId],
  );
  if (cell.rowCount === 0) return problemResponse(c, CELL_MISSING);
  if (cell.rows[0]!.blocked) {
    return problemResponse(c, new Problem(400, 'bad_request',
      `Ячейка ${cell.rows[0]!.code} заблокирована`, 'cellId'));
  }

  const r = await pool.query<{ version: string }>(
    `update line set cell_id = $2, version = version + 1, updated_at = now()
      where id = $1 and not deleted
      returning version::text`,
    [id, cellId],
  );
  if (r.rowCount === 0) {
    return problemResponse(c, new Problem(404, 'not_found', `Строка ${id} не найдена`));
  }
  return c.json({ id, cell: cell.rows[0]!.code, version: Number(r.rows[0]!.version) }, 200);
});

// --- M4: задание («В работе») -----------------------------------------------------

const jobRoute = createRoute({
  method: 'post',
  path: '/sales/jobs',
  tags: ['jobs'],
  summary: 'M4: перевести отмеченные строки в «Заказано» без создания заказа поставщику',
  request: {
    body: { content: { 'application/json': { schema: z.object({
      allowSplit: z.boolean().optional().default(false),
    }) } } },
  },
  responses: {
    200: { description: 'Итог задания', content: { 'application/json': { schema: z.object({
      jobId: uuid, state: z.string(), processed: z.number(), total: z.number(),
      skipped: z.array(z.string()),
    }) } } },
    409: { description: 'Нет отмеченных строк' },
  },
});

operations.openapi(jobRoute, async (c) => {
  const result = await runSalesJob({ kind: 'marked' });
  if (!result) return problemResponse(c, new Problem(409, 'nothing_marked', 'Нет отмеченных строк.'));
  return c.json(result, 200);
});
