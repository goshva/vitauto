import { Hono } from 'hono';
import { layout,esc } from './views/html.ts';
import { processPanel } from './views/processes.ts';
import { processLoad } from './process-load.ts';
import { PROCESSES, processById } from './domain/process-map.ts';

export const processesUi = new Hono();

processesUi.get('/processes', async c => c.html(layout({
  active:'processes', title:'Карта процессов', testId:'page-processes',
  body:processPanel(null,await processLoad()),
})));

processesUi.get('/ui/processes/panel', async c => {
  const id=c.req.query('process') ?? '';
  const process=processById(id);
  if (!process) return c.html(`<div id="process-panel" data-testid="process-panel">
    <p data-testid="process-error">Процесса «${esc(id)}» нет.</p></div>`,404);
  return c.html(processPanel(process,await processLoad()));
});

processesUi.get('/processes/:id', async c => {
  const id=c.req.param('id');
  const process=processById(id);
  if (!process) return c.html(layout({
    active:'processes', title:'Процесс не найден', testId:'page-process-missing',
    body:`<p data-testid="process-error">Процесса «${esc(id)}» нет. Есть ${PROCESSES.map(p=>p.id).join(', ')}</p>
      <a href="/processes">Вернуться к карте процессов</a>`,
  }),404);
  return c.html(layout({
    active:'processes', title:'Карта процессов', testId:'page-process-'+id,
    body:processPanel(process,await processLoad()),
  }));
});
