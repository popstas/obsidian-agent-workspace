// Общий набор случаев для двух реализаций tasks-list: tasks.sh (bash + awk) и
// tasks.ps1. Каждый случай гоняется через каждый найденный раннер, вывод и
// байты tasks.md обязаны совпадать.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync,
  symlinkSync, realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { REPO } from '../scripts/lib/repo.mjs';
import { BASH } from './helpers/bash.mjs';
import { psRunners, spawnSyncRetry } from './helpers/powershell.mjs';

const SCRIPTS = join(REPO, 'skills', 'tasks-list', 'scripts');
const NOW = '2026-12-27 12:00';

const temps = [];
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'oab-tasks-'));
  temps.push(dir);
  return dir;
}

function copyScripts(skillsDir) {
  const dir = join(skillsDir, 'tasks-list', 'scripts');
  mkdirSync(dir, { recursive: true });
  for (const f of ['tasks.sh', 'tasks.ps1']) copyFileSync(join(SCRIPTS, f), join(dir, f));
}

// Временный вольт с копией скилла и tasks.md (null - без tasks.md).
function vault(text) {
  const dir = tempDir();
  copyScripts(join(dir, 'skills'));
  if (text !== null) writeFileSync(join(dir, 'tasks.md'), text);
  return dir;
}

const read = (v) => readFileSync(join(v, 'tasks.md'), 'utf8');

function makeRunner(label, cmd, pre, file, skip) {
  const argv = (v, args, script) => [...pre, script ?? join(v, 'skills', 'tasks-list', 'scripts', file), ...args];
  const options = (v, { cwd, now, env } = {}) => ({
    cwd: cwd ?? v,
    env: { ...process.env, TASKS_LIST_NOW: now ?? NOW, ...env },
    encoding: 'utf8',
  });
  return {
    label,
    skip,
    cmd,
    file,
    argv,
    options,
    run: (v, args, opts = {}) => spawnSyncRetry(cmd, argv(v, args, opts.script), options(v, opts)),
  };
}

const runners = [
  makeRunner('bash', BASH, [], 'tasks.sh'),
  ...psRunners.map((s) => makeRunner(s.label, s.cmd,
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'], 'tasks.ps1', s.skip)),
];

// Успешный запуск: точный stdout.
function ok(r, v, args, opts) {
  const res = r.run(v, args, opts);
  assert.equal(res.status, 0, `${args.join(' ')}: ${res.stderr}`);
  return res.stdout.replace(/\r\n/g, '\n');
}

// Отказ: код, пустой stdout, файл не тронут. Возвращает stderr.
function fail(r, v, args, status, opts) {
  const before = read(v);
  const res = r.run(v, args, opts);
  assert.equal(res.status, status, `${args.join(' ')}: stdout=${res.stdout} stderr=${res.stderr}`);
  assert.equal(res.stdout, '');
  assert.equal(read(v), before, `${args.join(' ')}: отказ изменил tasks.md`);
  return res.stderr;
}

const lines = (...l) => l.map((s) => `${s}\n`).join('');

function each(name, fn) {
  for (const r of runners) {
    test(`${r.label}: ${name}`, { skip: r.skip }, (t) => fn(r, t));
  }
}

const SAMPLE = lines(
  '---',
  'projects:',
  '  - [[projects]]',
  '- [ ] внутри frontmatter не задача',
  '---',
  '# Week:',
  '- [x] Сделано давно ➕ 2026-12-01 ✅ 2026-12-02',
  '- ~~Отменённое дело~~',
  '- [ ] Обновить Прайс ➕ 2026-12-20',
  '\t- Ёлка: макет',
  '\t- другое',
  '\t\t- вложенный прайс',
  '- [/] В работе ➕ 2026-12-21 📅 2026-12-30',
  '- [ ] Позвонить Анне, Борису ➕ 2026-12-22',
  '- [ ] Позвонить Анне ➕ 2026-12-23',
  '',
  '# Week+',
  '- просто буллет',
  '- [ ] Долгая задача',
  '\t- Ёлка потом',
  '',
  '# Someday',
  '- [X] Закрытая заглавной',
  '',
  '> Активные задачи. Будущие: [[tasks-future]].',
);

each('list - заголовки и открытые задачи без подпунктов', (r) => {
  assert.equal(ok(r, vault(SAMPLE), ['list']), lines(
    '6: # Week:',
    '9: - [ ] Обновить Прайс ➕ 2026-12-20',
    '13: - [/] В работе ➕ 2026-12-21 📅 2026-12-30',
    '14: - [ ] Позвонить Анне, Борису ➕ 2026-12-22',
    '15: - [ ] Позвонить Анне ➕ 2026-12-23',
    '17: # Week+',
    '18: - просто буллет',
    '19: - [ ] Долгая задача',
    '22: # Someday',
  ));
});

each('show - блок открытой задачи, --all - и закрытой', (r) => {
  const v = vault(SAMPLE);
  assert.equal(ok(r, v, ['show', 'Обновить Прайс']), lines(
    '9: - [ ] Обновить Прайс ➕ 2026-12-20',
    '10: \t- Ёлка: макет',
    '11: \t- другое',
    '12: \t\t- вложенный прайс',
  ));
  // Точное название главнее вхождения, целая строка тоже подходит.
  assert.equal(ok(r, v, ['show', 'Позвонить Анне']), '15: - [ ] Позвонить Анне ➕ 2026-12-23\n');
  assert.equal(ok(r, v, ['show', '- [ ] Позвонить Анне, Борису ➕ 2026-12-22']),
    '14: - [ ] Позвонить Анне, Борису ➕ 2026-12-22\n');
  fail(r, v, ['show', 'Сделано давно'], 1);
  assert.equal(ok(r, v, ['show', 'Сделано давно', '--all']),
    '7: - [x] Сделано давно ➕ 2026-12-01 ✅ 2026-12-02\n');
  assert.equal(ok(r, v, ['show', '--all', 'Отменённое']), '8: - ~~Отменённое дело~~\n');
  fail(r, v, ['show', 'Отменённое'], 1);
  fail(r, v, ['show', 'позвонить анне'], 1); // регистр различается
});

each('show - два совпадения: код 1 и оба кандидата', (r) => {
  const err = fail(r, vault(SAMPLE), ['show', 'Позвонить'], 1);
  assert.match(err, /14: - \[ \] Позвонить Анне, Борису/);
  assert.match(err, /15: - \[ \] Позвонить Анне ➕/);
});

each('find - все слова в любом порядке без учёта регистра', (r) => {
  const v = vault(SAMPLE);
  assert.equal(ok(r, v, ['find', 'ПРАЙС ёлка']), lines(
    '9: - [ ] Обновить Прайс ➕ 2026-12-20',
    '10: \t- Ёлка: макет',
    '12: \t\t- вложенный прайс',
  ));
  assert.equal(ok(r, v, ['find', 'ЁЛКА']), lines(
    '9: - [ ] Обновить Прайс ➕ 2026-12-20',
    '10: \t- Ёлка: макет',
    '19: - [ ] Долгая задача',
    '20: \t- Ёлка потом',
  ));
  fail(r, v, ['find', 'заглавной'], 1);
  assert.equal(ok(r, v, ['find', 'заглавной', '--all']), '23: - [X] Закрытая заглавной\n');
  fail(r, v, ['find', 'прайс верблюд'], 1);
});

each('неверный вызов - код 2', (r) => {
  const v = vault(SAMPLE);
  for (const args of [[], ['delete', 'x'], ['list', 'x'], ['show'], ['show', 'a', 'b'],
    ['list', '--nope'], ['show', 'x', '--due', '2026-01-01'], ['show', '➕ 2026-01-01'],
    ['find', '  '], ['list', '--vault']]) {
    fail(r, v, args, 2);
  }
});

each('вольт ищется от пути вызова, --vault главнее', (r) => {
  const v = vault(lines('# Week:', '- [ ] Из вольта'));
  const other = vault(lines('# Week:', '- [ ] Из другого'));
  const expected = '2: - [ ] Из вольта\n';

  // из чужого каталога
  assert.equal(ok(r, v, ['list'], { cwd: other }), `1: # Week:\n${expected}`);
  assert.equal(ok(r, v, ['--vault', other, 'list'], { cwd: v }), '1: # Week:\n2: - [ ] Из другого\n');
  assert.equal(ok(r, v, ['list', '--vault', other]), '1: # Week:\n2: - [ ] Из другого\n');

  // через симлинк .claude/skills на скиллы вне вольта
  const base = vault(null);
  mkdirSync(join(v, '.claude'));
  symlinkSync(join(base, 'skills'), join(v, '.claude', 'skills'), 'junction');
  const linked = join(v, '.claude', 'skills', 'tasks-list', 'scripts', r.file);
  assert.equal(ok(r, v, ['list'], { cwd: other, script: linked }), `1: # Week:\n${expected}`);

  // из кеша плагинов: лежащий рядом чужой tasks.md не берётся
  const cache = join(tempDir(), 'plugins', 'cache', 'demo');
  copyScripts(join(cache, 'skills'));
  writeFileSync(join(cache, 'tasks.md'), lines('# Week:', '- [ ] Демо'));
  const plugged = join(cache, 'skills', 'tasks-list', 'scripts', r.file);
  assert.equal(ok(r, v, ['list'], { cwd: join(v, '.claude'), script: plugged }), `1: # Week:\n${expected}`);
});

each('tasks.md не найден - код 1', (r) => {
  const v = vault(null);
  for (const args of [['list'], ['list', '--vault', v]]) {
    const res = r.run(v, args);
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /tasks\.md/);
  }
});
