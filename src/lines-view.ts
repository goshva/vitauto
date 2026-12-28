import type {Context} from 'hono';
import {getCookie,setCookie} from 'hono/cookie';
import {userIdOf} from './auth.ts';

export const operationOf = (view:unknown) => view==='purchases'?'purchase':view==='sales'?'sale':'all';
export const viewOf = (operation:string) => operation==='purchase'?'purchases':operation==='all'?'all':'sales';

export function requestedOperation(c:Context) {
  const view=c.req.query('view');
  if (c.req.query('mode')==='orders' || c.req.query('orderKey'))
    return view==='purchases'?'purchase':'sale';
  const key='lines_view_'+userIdOf(c);
  if (c.req.path==='/ui/lines/panel' && c.req.query('rememberView')==='1' &&
      (view==='sales' || view==='purchases' || view==='all')) {
    setCookie(c,key,view,{path:'/',maxAge:31536000,httpOnly:true,sameSite:'Lax'});
    const query=new URLSearchParams(c.req.query());
    query.delete('rememberView');
    for (const [k,v] of [...query]) if (!v) query.delete(k);
    c.header('HX-Replace-Url','/lines?'+query.toString());
  }
  return operationOf(view ?? (c.req.query('queue') ? 'all' : getCookie(c,key)));
}
