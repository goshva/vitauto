import type {Context} from 'hono';
import type {PoolClient} from 'pg';
import {userIdOf} from './auth';
import {record} from './audit';
import {Invalid} from './customer-details';

export async function saveEmployeeAccount(db:PoolClient,c:Context,id:string,creating:boolean,remove:boolean,
  login:string,password:string) {
  const {rows:[employee]}=await db.query('select full_name,role,inactive from employee where id=$1',[id]);
  const {rows:[account]}=await db.query('select id,login,active from app_user where employee_id=$1 for update',[id]);
  if((remove || employee.inactive) && account?.id===userIdOf(c))
    throw new Invalid('Нельзя отключить свою учётную запись.');
  if(remove) {
    if((await db.query('select 1 from car where employee_id=$1 and deleted_at is null',[id])).rowCount)
      throw new Invalid('Сначала передайте автомобиль или снимите закрепление.');
    await db.query('update employee set inactive=true,deleted_at=now() where id=$1',[id]);
  }
  if(account) {
    if(password || (login && login!==account.login)) throw new Invalid('Логин постоянный. Сменить пароль можно в меню пользователя.');
    await db.query(`update app_user set full_name=$2,active=$3,
      deleted_at=case when $4 then now() else deleted_at end,
      session_version=session_version+case when active<>$3 or $4 then 1 else 0 end,
      version=version+1,updated_at=now() where id=$1`,[account.id,employee.full_name,!employee.inactive && !remove,remove]);
  } else if(creating || login || password) {
    if(remove || !['admin','storekeeper','mechanic','manager'].includes(employee.role))
      throw new Invalid('Для входа нужен сотрудник с одной из четырёх ролей.');
    if(!/^[a-zA-Z0-9._-]{3,64}$/.test(login)) throw new Invalid('Логин должен содержать от 3 до 64 латинских букв, цифр или знаков . _ -');
    if(password.length<12 || password.length>256 || !password.trim()) throw new Invalid('Укажите пароль от 12 до 256 символов.');
    const hash=await Bun.password.hash(password,{algorithm:'argon2id'});
    await db.query(`insert into app_user(employee_id,full_name,login,role,password_hash,active)
      values($1,$2,$3,$4,$5,$6)`,[id,employee.full_name,login,employee.role,hash,!employee.inactive]);
    await record(c,{entity:'employee',entityId:id,action:'create',field:'account_login',newValue:login,
      details:{role:employee.role}},db,{strict:true});
  }
}
