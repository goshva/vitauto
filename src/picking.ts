import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { Problem } from './problem.ts';

const TASK = 'Задание на комплектацию';
const DONE = 'Электронное подтверждение комплектации';
const PHOTO = 'Фото комплектации';

export async function savePicking(client: PoolClient, line: string, process: string, step: number,
  actor: string, confirm: boolean, photo?: {filename:string;content:string}) {
  const values = [line,process,step,actor];
  const insert = async (title:string, reference:string|null, filename?:string, bytes?:Buffer) =>
    (await client.query<{id:string}>(`insert into step_evidence
      (line_id,process_id,process_step,actor_id,document_title,reference,filename,contents)
      values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [...values,title,reference,filename,bytes])).rows[0]!.id;

  let photoId: string | undefined;
  if (photo) {
    const b = Buffer.from(photo.content,'base64');
    if (b.length > 5242880) throw new Problem(413,'file_size','Размер фото превышает 5 МБ.');
    const type = b.subarray(0,3).toString('hex') === 'ffd8ff' ? 'jpg'
      : b.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ? 'png'
      : b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP' ? 'webp' : null;
    if (!confirm || !type) throw new Problem(400,'photo_required','На K3 можно приложить фото JPEG, PNG или WebP.');
    photoId = await insert(PHOTO,null,'picking.'+type,b);
  }
  const task = confirm && (await client.query(`select id,reference from step_evidence where line_id=$1
    and process_id=$2 and process_step=$3-1 and document_title=$4 and reference is not null
    order by created_at desc limit 1`,[line,process,step,TASK])).rows[0];
  const part = (await client.query(`select "internalOrderNumber","clientOrderNumber",customer,
    "stockCell",batch,"nomenclatureArticle",nomenclature,"factName","factArticle","nomenclatureUnit",quantity
    from line_view where id=$1`,[line])).rows[0];
  if (!part) throw new Problem(409,'missing_line','Строка недоступна.');
  if (task) {
    const original = JSON.parse(task.reference);
    if (original.nomenclatureArticle !== part.nomenclatureArticle || original.nomenclature !== part.nomenclature ||
        Number(original.quantity) !== Number(part.quantity))
      throw new Problem(409,'picking_changed','Состав задания изменился. Сверьте номенклатуру и количество с менеджером.');
  }
  // Для старых строк и начального K3 в процессе брака сохраняем самостоятельное подтверждение.
  const id = await insert(confirm ? DONE : TASK,JSON.stringify({...part,task:task?.id,photoId}));
  return photoId ? [photoId,id] : [id];
}

export async function pickingDocs(id?:string, line?:string) {
  return (await pool.query(`
    with picking as materialized (
      select id,line_id,process_id,process_step,actor_id,created_at,document_title,reference::jsonb as part
      from step_evidence where document_title in ($1,$2) and reference is not null
        and ($4::uuid is null or line_id=$4)
    )
    select t.id,t.line_id,t.part,u.login as author,l.version,l.process_id,l.process_step,
      (select role from audit_log where entity='line' and entity_id=t.line_id and action='step'
        and details->'evidence' ? k.id::text limit 1) as confirmed_role,
      to_char(t.created_at at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') as issued,
      a.login as keeper,to_char(k.created_at at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') as completed,
      k.part->>'photoId' as photo, t.document_title=$2 as standalone
    from picking t left join app_user u on u.id=t.actor_id
    left join line l on t.id=$3 and l.id=t.line_id and not l.deleted
      and l.process_id=t.process_id and l.process_step=t.process_step+1
      and t.id=(select p.id from picking p where p.line_id=t.line_id and p.process_id=t.process_id
        and p.process_step=t.process_step and p.document_title=$1 order by p.created_at desc limit 1)
    left join picking k on k.line_id=t.line_id and k.document_title=$2
      and (k.id=t.id or k.part->>'task'=t.id::text)
    left join app_user a on a.id=k.actor_id
    where (t.document_title=$1 or t.part->>'task' is null)
      and ($3::uuid is null or t.id=$3)
    order by (k.id is null) desc,t.created_at desc,t.id limit 200`,[TASK,DONE,id,line])).rows;
}
