import {test,expect} from 'bun:test';
import {pool} from '../../src/db.ts';
import {seedRefs,seedExtra} from '../../db/seed.ts';
import {request} from '../helpers/request.ts';

const html=async(url:string)=>{
  const response=await request(url,{headers:{accept:'text/html'}});
  expect(response.status).toBe(200);
  return response.text();
};

test('Счета · общий отбор, числовой порядок, итог, страницы и оплата с сохранением фильтра',async()=>{
  await seedRefs();
  await seedExtra.clear();
  await pool.query(`insert into invoice(number,date,counterparty_id,kind,status,amount,comment)
    select 'СЧ-'||i,'2026-03-16 23:59'::timestamp,'66666666-6666-6666-6666-666666666601',
      'outgoing','sent',i,'За масло 5%' from generate_series(1,15) i`);
  const query='number=сч-&counterparty=иванов&comment=МАСЛО&kind=outgoing&status=sent&min=2&max=13&from=2026-03-16&to=2026-03-16&size=10&sort=amount';
  const page=await html('/invoices?'+query);
  expect(page).toContain('1–10 из 12');
  expect(page).toContain('<strong>90.00</strong>');
  expect(page).toContain('16.03.2026');
  expect(page.indexOf('>13.00<')).toBeLessThan(page.indexOf('>9.00<'));
  const next=page.match(/href="([^"]+)">Вперёд →/);
  expect(next).toBeTruthy();
  const last=await html(next![1]!.replaceAll('&amp;','&'));
  expect(last).toContain('11–12 из 12');
  const action=last.match(/data-testid="invoice-action-([^"]+)-paid"\s+hx-post="([^"]+)"/);
  expect(action).toBeTruthy();
  const paid=await request(action![2]!.replaceAll('&amp;','&'),{method:'POST',
    body:new URLSearchParams({id:action![1]!,to:'paid'})});
  expect(paid.status).toBe(200);
  const updated=await paid.text();
  expect(updated).toContain('11–11 из 11');
  expect(updated).toContain('<strong>87.00</strong>');
  expect(updated).not.toContain(action![1]!);
  for(const token of ['сч-','иванов','МАСЛО','outgoing','sent','2026-03-16']) {
    const other=({outgoing:'incoming',sent:'draft','2026-03-16':'2026-03-17'} as Record<string,string>)[token] ?? 'zzz';
    expect(await html('/invoices?'+query.replace(token,other))).toContain('invoices-empty');
  }
  expect(await html('/invoices?comment=%25&sort=amount-asc&size=10&page=999')).toContain('11–15 из 15');
});
