import {test, expect} from 'bun:test';
import {actionsPanel} from '../../src/views/actions.ts';

const row = {id:'a',version:2,status:'ordered',processId:'happy',processStep:4};
test('Панель предлагает соседний узел и отдельное завершение с клоном',()=>{
  const html = actionsPanel([row,{...row,id:'b'}],{role:'manager'});
  expect(html).toContain('Далее → P1');
  expect(html).toContain('aria-label="Вернуться на шаг 3 в новых строках"');
  expect(html).not.toMatch(/клон/i);
  expect(html).toContain('Новый процесс с шага 3 · M2');
  expect(html).toContain('name="versions" value="2,2"');
  expect(html).not.toContain('type="file"');
  expect(html).not.toContain('chain-supply');
  expect(html).not.toContain('action-reserve');
});
test('Нет действий с неполным, смешанным или завершённым выбором',()=>{
  for (const html of [
    actionsPanel([row],{hiddenMarkedIds:['a']}),
    actionsPanel([row,{...row,processStep:5}]),
    actionsPanel([{...row,status:'closed'}]),
    actionsPanel([{...row,processId:null}]),
    actionsPanel([row],{role:'storekeeper'}),
  ]) {
    expect(html).not.toContain('/ui/lines/clone');
    expect(html).not.toContain('/ui/lines/step');
    expect(html).toContain('print-panel');
  }
});
test('На первом шаге нет клонирования',()=>{
  expect(actionsPanel([{...row,processStep:1,status:'new'}],{role:'admin'})).not.toContain('/ui/lines/clone');
});
