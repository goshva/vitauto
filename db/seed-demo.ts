import { Pool } from 'pg';
import { DATABASE_URL } from '../src/db.ts';
import { MIGRATIONS_DIR, runMigrations } from './migrate.ts';
import { seedParts } from './seed-parts.ts';
import { seedMoscowCustomers } from './seed-moscow-customers.ts';
import { demoWarehouse } from './seed-zones.ts';

const database = 'vitauto_demo_office';
const url = new URL(DATABASE_URL);
if (url.searchParams.has('database') || url.searchParams.has('dbname'))
  throw Error('Укажите имя базы в пути DATABASE_URL.');
url.pathname = '/' + database;

async function ensureDatabase() {
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const pool = new Pool({connectionString:admin.href});
  try {
    const found = await pool.query('select 1 from pg_database where datname=$1',[database]);
    if (!found.rowCount) await pool.query('create database vitauto_demo_office');
  } finally { await pool.end(); }
}

async function prepare(reset:boolean) {
  await ensureDatabase();
  const pool = new Pool({connectionString:url.href});
  try {
    const {rows:[target]} = await pool.query('select current_database() as name');
    if (target.name!==database) throw Error('Подключение не к демонстрационной базе.');
    console.log('Подготовка базы '+database);
    const result = await runMigrations(pool,MIGRATIONS_DIR);
    if (result.exitCode) throw Error(result.problems.join('\n'));
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query("set local lock_timeout='5s'");
      await db.query("select pg_advisory_xact_lock(hashtext('vitauto_demo_office'))");
      const {rows:[state]} = await db.query(`select
        exists(select 1 from stock_move where id='de000000-0000-0000-0000-000000000001') as initialized,
        exists(select 1 from customer_order union all select 1 from supplier_order
          union all select 1 from line union all select 1 from work_order union all select 1 from invoice
          union all select 1 from shipment union all select 1 from receipt union all select 1 from return_order
          union all select 1 from stock_move where comment is distinct from 'Начальный остаток для демонстрации') as populated`);
      if (state.populated && (!state.initialized || !reset))
        throw Error(state.initialized ? 'Демо уже заполнено. Для запуска используйте bun run demo. Для очистки демо добавьте --reset.'
          : 'В базе есть данные другого стенда. Очистка отменена.');
      if (state.initialized && reset) {
        await db.query(`truncate line_mark, line_fact, stock_move, line, customer_order, supplier_order,
          receipt, shipment, return_order, work_order, invoice, notice, job, idempotency_key,
          scheduled_job_run, invoice_allocation, line_order_part, line_selection, line_service,
          mechanic_plan, order_reminder, return_item, step_evidence, zone_task, demo_line_examples restart identity`);
      } else if (!state.initialized) {
        for (const name of ['refs','users']) {
          await db.query(await Bun.file(new URL('./seed/templates/'+name+'.sql',import.meta.url)).text());
        }
        await seedMoscowCustomers(db);
        console.log('Загрузка полного каталога запчастей…');
        await seedParts(db);
      }
      await db.query(await Bun.file(new URL('./seed/line-services.sql',import.meta.url)).text());
      // Входящие остатки без строк заказа и резервов. Масло и масляный фильтр доступны для закупки.
      if (!state.initialized || reset) await db.query(`insert into stock_move(id,nomenclature_id,warehouse_id,cell_id,batch_id,kind,quantity,comment)
        select ('de000000-0000-0000-0000-00000000000'||s.i)::uuid,
          ('77777777-7777-7777-7777-77777777770'||s.part)::uuid,$1,c.id,
          'dd000000-0000-0000-0000-000000000001','receipt',s.qty,'Начальный остаток для демонстрации'
        from (values (1,7,'A-01',18),(2,5,'A-01',24),(3,4,'A-02',10),(4,3,'A-02',6)) s(i,part,cell,qty)
        join storage_cell c on c.code=s.cell and c.warehouse_id=$1 and not c.blocked and c.deleted_at is null`,[demoWarehouse]);
      const {rows:[counts]} = await db.query(`select
        (select count(*) from customer_order) as orders,(select count(*) from supplier_order) as purchases,
        (select count(*) from work_order) as repairs,(select count(*) from line) as lines,
        (select count(*) from nomenclature) as parts,(select count(*) from counterparty where is_customer) as customers,
        (select count(*) from app_user where active) as users,
        (select count(*) from stock_balance where on_hand>0 and reserved=0) as stocked`);
      if (+counts.orders || +counts.purchases || +counts.repairs || +counts.lines ||
          !+counts.parts || !+counts.customers || !+counts.users || +counts.stocked!==4)
        throw Error('Не прошла проверка демо. '+JSON.stringify(counts));
      await db.query('commit');
      console.log(database,counts);
      console.log('Запуск демо — bun run demo');
    } catch (error) {
      await db.query('rollback');
      throw error;
    } finally { db.release(); }
  } finally { await pool.end(); }
}

if (import.meta.main) {
  const args=process.argv.slice(2);
  if (args.length===1 && args[0]==='--start') {
    const child=Bun.spawn([process.execPath,'src/server.ts'],{
      env:{...process.env,DATABASE_URL:url.href,PORT:'18191',VITAUTO_BACKUP_DIR:'backups/demo-office'},
      stdin:'inherit',stdout:'inherit',stderr:'inherit',
    });
    process.exit(await child.exited);
  } else if (!args.length || (args.length===1 && args[0]==='--reset')) {
    await prepare(args.length===1);
  } else throw Error('Используйте bun run db:seed:demo [--reset] или bun run demo');
}
