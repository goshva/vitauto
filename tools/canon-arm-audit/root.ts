// Корневые пути: initmeta.dir (Bun 1.4) — без /C:/-формата, который ломает bun fs на Windows.
import { resolve } from 'node:path';
export const ROOT = resolve(import.meta.dir, '..', '..');
export const SPEC = resolve(ROOT, 'spec', 'canon');
export const REP = resolve(ROOT, 'reports', 'canon-arm');
export const WORK = resolve(REP, '_work');
import { mkdirSync } from 'node:fs';
mkdirSync(WORK, { recursive: true });
mkdirSync(resolve(REP, 'fixtures'), { recursive: true });