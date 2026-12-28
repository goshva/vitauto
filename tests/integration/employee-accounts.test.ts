import {test,expect} from 'bun:test';
import {request} from '../helpers/request';
import {pool} from '../../src/db';
import {seedRefs} from '../../db/seed';
import {resetLoginAttempts} from '../../src/rate-limit';

test('Личные учётные записи, неизменные роли, смена пароля, отзыв входа и архив',async()=>{
  await seedRefs();
  resetLoginAttempts();
  const full_name='Иван Иванов '+crypto.randomUUID().slice(0,6);
  const login='staff-'+crypto.randomUUID(), initialPassword=crypto.randomUUID(), next=crypto.randomUUID();
  const dir='/directories?kind=employees';
  const post=(path:string,data:Record<string,string>,cookie?:string)=>request(path,{
    method:'POST',body:new URLSearchParams(data),headers:cookie?{cookie}:{}});
  const create=(role:string,user=login)=>post(dir,{role,full_name,login:user,initialPassword});
  const signIn=(password:string)=>post('/login',{login,password});
  const cookie=(r:Response)=>r.headers.get('set-cookie')!.split(';')[0]!;
  const account=async()=> (await pool.query('select * from app_user where login=$1',[login])).rows[0];
  try {
    expect((await create('municipality')).status).toBe(400);
    expect((await create('manager')).status).toBe(303);
    expect((await create('admin',login.toUpperCase())).status).toBe(400);
    expect((await create('mechanic',login+'2')).status).toBe(303);
    const first=await account();
    expect(first.role).toBe('manager');
    expect(first.last_login_at).toBeNull();
    const edit=dir+'&edit='+first.employee_id;
    expect((await post(edit,{version:'1',role:'admin'})).status).toBe(400);
    expect((await signIn('wrong')).status).toBe(401);
    expect((await account()).last_login_at).toBeNull();
    const old=cookie(await signIn(initialPassword));
    expect((await account()).last_login_at).toBeInstanceOf(Date);
    expect((await post('/account/password',{current:'wrong',next,repeat:next},old)).status).toBe(400);
    expect((await post('/account/password',{current:initialPassword,next,repeat:next},old)).status).toBe(303);
    const me=(cookie:string)=>request('/api/whoami',{headers:{cookie}});
    expect((await me(old)).status).toBe(401);
    expect((await signIn(initialPassword)).status).toBe(401);
    const fresh=cookie(await signIn(next));
    expect((await me(fresh)).status).toBe(200);
    expect((await post(edit,{version:'1',remove:'1'})).status).toBe(303);
    expect((await me(fresh)).status).toBe(401);
    expect((await signIn(next)).status).toBe(401);
    const deleted=await account();
    expect(deleted.deleted_at).toBeInstanceOf(Date);
    expect(deleted.updated_at>=deleted.created_at).toBe(true);
    const audit=await request('/audit?login='+login,{headers:{accept:'text/html'}});
    expect(audit.status).toBe(200);
    expect(await audit.text()).toContain('Смена пароля');
    const history=await request('/audit?entity=employee&entityId='+first.employee_id,{headers:{accept:'text/html'}});
    expect(history.status).toBe(200);
    expect(await history.text()).toContain(full_name);
    const logs=JSON.stringify((await pool.query('select * from audit_log where user_id=$1 or entity_id=$2',[first.id,first.employee_id])).rows);
    for(const secret of [initialPassword,next,deleted.password_hash]) expect(logs).not.toContain(secret);
    expect((await (await request(dir+'&archive=1')).text()).includes(login)).toBe(true);
  } finally {
    await pool.query('delete from app_user where full_name=$1',[full_name]);
    await pool.query('delete from employee where full_name=$1',[full_name]);
    resetLoginAttempts();
  }
},30000);
