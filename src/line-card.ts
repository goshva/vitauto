import { Hono } from 'hono';
import { roleOf, userIdOf } from './auth.ts';
import { pool } from './db.ts';
import { uuid } from './domain/uuid.ts';
import { manualLineField } from './domain/manual-line-fields.ts';
import { projectCanonLine } from './domain/canon-projection.ts';
import { LIST_SQL } from './lines-query.ts';
import { actorOfId } from './selection.ts';
import { displayValue } from './views/cell-value.ts';

export const lineCard = new Hono();
lineCard.get('/ui/lines/:id/card', async c => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const actor = userIdOf(c), role = roleOf(c);
  const sql = LIST_SQL.replace('$ACTOR','$2').replace('%WHERE%','where v.id=$1').replace('%LIMIT%','1');
  const { rows } = await pool.query(sql,[id.data,actorOfId(actor)]);
  const row = rows[0];
  if (!row) return c.notFound();
  const { rows: parts } = await pool.query(
    `select coalesce(n.name, f.fact_name) as name, coalesce(n.article, f.fact_article) as article,
            coalesce(l.quantity::text, f.fact_qty) as quantity, coalesce(u.name, f.fact_unit) as unit
       from line current_line
       join line l on l.operation = current_line.operation and not l.deleted
        and case when current_line.operation = 'purchase' and current_line.supplier_order_id is not null
                 then l.supplier_order_id = current_line.supplier_order_id
                 else l.customer_order_id = current_line.customer_order_id end
       left join nomenclature n on n.id = l.nomenclature_id
       left join unit u on u.id = n.unit_id
       left join line_fact f on f.id = l.id
      where current_line.id = $1 and n.kind is distinct from 'service'
        and (n.kind = 'good' or (l.norm_hours is null and l.service_type_id is null))
        and coalesce(n.name, f.fact_name, n.article, f.fact_article) is not null
      order by name, article, l.id`, [id.data]);
  const cells = projectCanonLine(row,role).cells.map(cell => {
    const field = manualLineField(cell.id,row,role,actor);
    const value = cell.id === 'code_aa' && row.analogCode
      ? `Внутренний: ${cell.value} · Код аналога: ${row.analogCode}`
      : field ? cell.value : displayValue(cell.id, cell.value);
    return { title:cell.title, value, state:cell.state, demo:cell.sourceStatus === 'DEMO',
      field, editor:cell.editor };
  });
  return c.json({id:id.data,number:row.internalOrderNumber ?? row.clientOrderNumber,
    process:row.processId,step:row.processStep,version:row.version,cells,parts});
});
