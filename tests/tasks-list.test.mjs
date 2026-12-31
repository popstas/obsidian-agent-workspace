// Общий набор случаев для двух реализаций tasks-list: tasks.sh (bash + awk) и
// tasks.ps1. Каждый случай гоняется через каждый найденный раннер, вывод и
// байты tasks.md обязаны совпадать.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync,
  symlinkSync, realpathSync, readdirSync, existsSync, utimesSync, lstatSync, statSync,
} from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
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

// ---- Запись: add, sub, close, move ----

const leftovers = (v) => readdirSync(v).filter((n) => n.startsWith('.tasks.md')).sort();

// Успешная запись: возвращает stdout без последней строки - полного пути файла.
function wrote(r, v, args, opts) {
  const out = ok(r, v, args, opts).split('\n');
  assert.equal(out.pop(), '');
  // native раскрывает короткие имена Windows (RUNNER~1): PowerShell печатает длинные.
  assert.equal(realpathSync.native(out.pop()), realpathSync.native(join(v, 'tasks.md')));
  assert.deepEqual(leftovers(v), [], 'после записи остались замок или временный файл');
  return out.map((l) => `${l}\n`).join('');
}

// Отказ команды записи: fail() плюс ни замка, ни временного файла.
function refuse(r, v, args, status, opts) {
  const err = fail(r, v, args, status, opts);
  assert.deepEqual(leftovers(v), []);
  return err;
}

// Повтор: код 0, файл тот же.
function same(r, v, args, opts) {
  const before = read(v);
  const out = wrote(r, v, args, opts);
  assert.equal(read(v), before, `${args.join(' ')}: повтор изменил tasks.md`);
  return out;
}

const WEEK = [
  '# Week:',
  '- [x] Старая ➕ 2026-12-01 ✅ 2026-12-02',
  '',
  '- [ ] Первая ➕ 2026-12-20',
  '\t- Проект: [[projects]] (Демо)',
  '\t- шаг',
  '\t\t- под шагом',
  '- [ ] Вторая ➕ 2026-12-21',
  '',
];
const PLUS = ['# Week+', '- [ ] Дальняя ➕ 2026-12-22', '', '> Активные задачи.'];
const BASE = lines(...WEEK, ...PLUS);

// BASE с заменой: at - номер строки (с 1), drop - сколько убрать, add - вставить.
function edited(...changes) {
  const out = [...WEEK, ...PLUS];
  for (const [at, drop, ...add] of changes.sort((a, b) => b[0] - a[0])) out.splice(at - 1, drop, ...add);
  return lines(...out);
}

each('add - перед первой открытой задачей week', (r) => {
  const v = vault(BASE);
  assert.equal(wrote(r, v, ['add', 'Новая']), '4: - [ ] Новая ➕ 2026-12-27\n');
  assert.equal(read(v), edited([4, 0, '- [ ] Новая ➕ 2026-12-27']));
});

each('add --due --sub - подпункты табом, уровень глубже - ведущим табом', (r) => {
  const v = vault(BASE);
  const block = ['- [ ] Новая ➕ 2026-12-27 📅 2026-12-31', '\t- https://example.com/a?b=1&c=2',
    '\t- [ ] проверить', '\t\t- как проверить'];
  assert.equal(
    wrote(r, v, ['add', 'Новая', '--due', '2026-12-31', '--sub', 'https://example.com/a?b=1&c=2',
      '--sub', '- [ ] проверить', '--sub', '\tкак проверить']),
    lines(...block.map((l, i) => `${4 + i}: ${l}`)),
  );
  assert.equal(read(v), edited([4, 0, ...block]));
});

each('add --end и --to - после последней задачи раздела, выше легенды', (r) => {
  let v = vault(BASE);
  wrote(r, v, ['add', 'Новая', '--end']);
  assert.equal(read(v), edited([9, 0, '- [ ] Новая ➕ 2026-12-27']));

  v = vault(BASE);
  wrote(r, v, ['add', 'Новая', '--to', 'week+']);
  assert.equal(read(v), edited([12, 0, '- [ ] Новая ➕ 2026-12-27']));

  // свой раздел без задач, регистр и двоеточие в названии не важны
  v = vault(lines('# Week:', '- [ ] a', '# Когда-нибудь:', '', '> легенда'));
  wrote(r, v, ['add', 'Новая', '--to', 'КОГДА-НИБУДЬ']);
  assert.equal(read(v), lines('# Week:', '- [ ] a', '# Когда-нибудь:', '- [ ] Новая ➕ 2026-12-27', '', '> легенда'));
});

each('add в week без открытых задач и без задач вовсе', (r) => {
  let v = vault(lines('# Week:', '- [x] a', '\t- b', '- ~~c~~', '', '# Week+'));
  wrote(r, v, ['add', 'Новая']);
  assert.equal(read(v), lines('# Week:', '- [x] a', '\t- b', '- ~~c~~', '- [ ] Новая ➕ 2026-12-27', '', '# Week+'));

  v = vault(lines('# Week:', '', '# Week+'));
  wrote(r, v, ['add', 'Новая']);
  assert.equal(read(v), lines('# Week:', '- [ ] Новая ➕ 2026-12-27', '', '# Week+'));
});

each('add - нет раздела: код 1 со списком разделов', (r) => {
  const v = vault(lines('# Someday', '- [ ] a'));
  assert.match(refuse(r, v, ['add', 'Новая'], 1), /Someday/);
  assert.match(refuse(r, v, ['add', 'Новая', '--to', 'week+'], 1), /Someday/);
});

each('add - открытая задача с тем же названием: код 1', (r) => {
  const v = vault(BASE);
  assert.match(refuse(r, v, ['add', 'Первая'], 1), /4: - \[ \] Первая/);
  refuse(r, v, ['add', '- [ ] Дальняя ➕ 2026-01-01'], 1);
  wrote(r, v, ['add', 'Старая']); // закрытая не мешает
  wrote(r, v, ['add', 'Перв']); // часть названия - другая задача
});

each('add - даты из текста: второй ➕ не ставится, порядок ➕ 📅', (r) => {
  const v = vault(BASE);
  wrote(r, v, ['add', 'Отчёт ➕ 2026-12-05']);
  wrote(r, v, ['add', 'Звонок 📅 2026-12-30 Анне']);
  wrote(r, v, ['add', 'Счёт 📅 2027-01-10 ➕ 2026-12-06']);
  assert.match(read(v), /^- \[ \] Отчёт ➕ 2026-12-05$/m);
  assert.match(read(v), /^- \[ \] Звонок Анне ➕ 2026-12-27 📅 2026-12-30$/m);
  assert.match(read(v), /^- \[ \] Счёт ➕ 2026-12-06 📅 2027-01-10$/m);
  refuse(r, v, ['add', 'Ещё 📅 2026-12-30', '--due', '2026-12-31'], 2);
});

each('add и sub - неверный вызов: код 2', (r) => {
  const v = vault(BASE);
  for (const args of [['add'], ['add', ''], ['add', 'a\nb'], ['add', '➕ 2026-12-01'],
    ['add', 'x', '--due', '31.12.2026'], ['add', 'x', '--due'], ['add', 'x', '--sub', ''],
    ['add', 'x', '--sub', '\t\tдва таба'], ['add', 'x', '--to', ''], ['add', 'x', '--date', '2026-01-01'],
    ['sub', 'Первая'], ['sub', 'Первая', '\t- '], ['sub', 'Первая', '\t\tдва таба'], ['sub', 'Первая', 'a\nb'],
    ['close', 'Первая', '--date', 'вчера'], ['move', 'Первая'], ['close', 'Первая', 'Вторая']]) {
    refuse(r, v, args, 2);
  }
  // таб без прямого подпункта - некуда вложить
  refuse(r, v, ['sub', 'Вторая', '\tглубже'], 1);
  refuse(r, v, ['add', 'x', '--sub', '\tглубже'], 1);
});

each('sub - в конец блока, повтор не пишет', (r) => {
  const v = vault(BASE);
  assert.equal(wrote(r, v, ['sub', 'Первая', '- [ ] позвонить']), '8: \t- [ ] позвонить\n');
  assert.equal(read(v), edited([8, 0, '\t- [ ] позвонить']));
  assert.equal(same(r, v, ['sub', 'Первая', '[ ] позвонить']), '8: \t- [ ] позвонить\n');
  assert.equal(same(r, v, ['sub', 'Первая', 'шаг']), '6: \t- шаг\n');
});

each('sub с табом - третьим уровнем под последним прямым подпунктом', (r) => {
  const v = vault(BASE);
  assert.equal(wrote(r, v, ['sub', 'Первая', '\tпроверить']), '8: \t\t- проверить\n');
  assert.equal(read(v), edited([8, 0, '\t\t- проверить']));
  same(r, v, ['sub', 'Первая', '\t- проверить']);
  same(r, v, ['sub', 'Первая', '\tпод шагом']);
  // тот же текст уровнем выше - другой подпункт
  wrote(r, v, ['sub', 'Первая', 'под шагом']);
});

each('sub - прямой подпункт ищется и в блоке с отступом пробелами', (r) => {
  const v = vault(lines('# Week:', '- [ ] a', '    - Статус: старый', '        - деталь'));
  same(r, v, ['sub', 'a', 'Статус: старый']);
  wrote(r, v, ['sub', 'a', 'Статус: новый']);
  assert.equal(read(v), lines('# Week:', '- [ ] a', '    - Статус: новый', '        - деталь'));
});

each('sub Статус - замена, после Сессия/Задача/Проект или первым', (r) => {
  const v = vault(BASE);
  wrote(r, v, ['sub', 'Первая', 'Статус: жду']);
  assert.equal(read(v), edited([6, 0, '\t- Статус: жду']));
  wrote(r, v, ['sub', 'Первая', 'Статус: готово']);
  assert.equal(read(v), edited([6, 0, '\t- Статус: готово']));
  same(r, v, ['sub', 'Первая', 'Статус: готово']);

  const w = vault(lines('# Week:', '- [ ] a', '\t- Сессия x', '\t- Задача: https://example.com/1',
    '\t\t- деталь', '\t- заметка'));
  wrote(r, w, ['sub', 'a', 'Статус: жду']);
  assert.equal(read(w), lines('# Week:', '- [ ] a', '\t- Сессия x', '\t- Задача: https://example.com/1',
    '\t\t- деталь', '\t- Статус: жду', '\t- заметка'));

  const u = vault(lines('# Week:', '- [ ] a', '\t- заметка'));
  wrote(r, u, ['sub', 'a', 'Статус: жду']);
  assert.equal(read(u), lines('# Week:', '- [ ] a', '\t- Статус: жду', '\t- заметка'));
});

each('sub Сессия - после последней Сессия в начале блока, иначе первым', (r) => {
  const v = vault(BASE);
  wrote(r, v, ['sub', 'Первая', 'Сессия one']);
  assert.equal(read(v), edited([5, 0, '\t- Сессия one']));
  wrote(r, v, ['sub', 'Первая', 'Сессия two']);
  assert.equal(read(v), edited([5, 0, '\t- Сессия one', '\t- Сессия two']));
  same(r, v, ['sub', 'Первая', 'Сессия one']);

  const w = vault(lines('# Week:', '- [ ] a', '\t- заметка', '\t- Сессия старая'));
  wrote(r, w, ['sub', 'a', 'Сессия новая']);
  assert.equal(read(w), lines('# Week:', '- [ ] a', '\t- Сессия новая', '\t- заметка', '\t- Сессия старая'));
});

each('sub --all - в закрытую задачу', (r) => {
  const v = vault(BASE);
  refuse(r, v, ['sub', 'Старая', 'итог'], 1);
  wrote(r, v, ['sub', 'Старая', 'итог', '--all']);
  assert.equal(read(v), edited([3, 0, '\t- итог']));
});

each('close - x, ✅ и переезд блока перед первой открытой week', (r) => {
  let v = vault(BASE);
  assert.equal(wrote(r, v, ['close', 'Вторая']), '4: - [x] Вторая ➕ 2026-12-21 ✅ 2026-12-27\n');
  assert.equal(read(v), edited([8, 1], [4, 0, '- [x] Вторая ➕ 2026-12-21 ✅ 2026-12-27']));

  // из Week+ - в week
  v = vault(BASE);
  wrote(r, v, ['close', 'Дальняя', '--date', '2026-12-24']);
  assert.equal(read(v), edited([11, 1], [4, 0, '- [x] Дальняя ➕ 2026-12-22 ✅ 2026-12-24']));

  // первая открытая остаётся на месте, подзадачи не закрываются
  v = vault(lines('# Week:', '- [ ] a', '\t- [ ] sub', '- [/] b'));
  wrote(r, v, ['close', 'a']);
  assert.equal(read(v), lines('# Week:', '- [x] a ✅ 2026-12-27', '\t- [ ] sub', '- [/] b'));
  wrote(r, v, ['close', 'b']); // открытых больше нет
  assert.equal(read(v), lines('# Week:', '- [x] a ✅ 2026-12-27', '\t- [ ] sub', '- [x] b ✅ 2026-12-27'));

  // буллет без чекбокса
  v = vault(lines('# Week:', '- [ ] a', '- просто'));
  wrote(r, v, ['close', 'просто']);
  assert.equal(read(v), lines('# Week:', '- [x] просто ✅ 2026-12-27', '- [ ] a'));
});

each('close - до 06:00 это вчерашний день', (r) => {
  for (const [now, date] of [
    ['2026-12-28 02:30', '2026-12-27'], ['2026-03-01 02:30', '2026-02-28'], ['2028-03-01 00:00', '2028-02-29'],
    ['2027-01-01 05:59', '2026-12-31'], ['2026-08-09 01:00', '2026-08-08'], ['2026-12-28 06:00', '2026-12-28'],
  ]) {
    const v = vault(lines('# Week:', '- [ ] a'));
    wrote(r, v, ['close', 'a'], { now });
    assert.equal(read(v), lines('# Week:', `- [x] a ✅ ${date}`), now);
  }
});

each('close уже закрытой - дописывает ✅ и переносит, готовое не трогает', (r) => {
  // всё уже так
  let v = vault(BASE);
  assert.equal(same(r, v, ['close', 'Старая']), '2: - [x] Старая ➕ 2026-12-01 ✅ 2026-12-02\n');

  // в closed-зоне week без ✅ - только дописать, порядок закрытых не менять
  v = vault(lines('# Week:', '- [x] a', '- [x] b ✅ 2026-12-01', '- [ ] c'));
  wrote(r, v, ['close', 'a']);
  assert.equal(read(v), lines('# Week:', '- [x] a ✅ 2026-12-27', '- [x] b ✅ 2026-12-01', '- [ ] c'));

  // закрытая вне week - переносится, ✅ не меняется
  v = vault(lines('# Week:', '- [ ] c', '# Week+', '- [X] a ✅ 2026-12-01'));
  wrote(r, v, ['close', 'a']);
  assert.equal(read(v), lines('# Week:', '- [X] a ✅ 2026-12-01', '- [ ] c', '# Week+'));

  // открытая главнее закрытой с тем же названием; две закрытые - отказ
  v = vault(lines('# Week:', '- [x] a ✅ 2026-12-01', '- [ ] a'));
  wrote(r, v, ['close', 'a']);
  assert.equal(read(v), lines('# Week:', '- [x] a ✅ 2026-12-01', '- [x] a ✅ 2026-12-27'));
  refuse(r, v, ['close', 'a'], 1);
  refuse(r, v, ['close', 'нет такой'], 1);
});

each('close без раздела week - код 1', (r) => {
  refuse(r, vault(lines('# Someday', '- [ ] a')), ['close', 'a'], 1);
});

each('move - на место вставки add, уже там - без записи', (r) => {
  let v = vault(BASE);
  assert.equal(wrote(r, v, ['move', 'Первая', 'week+']), '8: - [ ] Первая ➕ 2026-12-20\n');
  assert.equal(read(v), edited([4, 4], [12, 0, '- [ ] Первая ➕ 2026-12-20', '\t- Проект: [[projects]] (Демо)',
    '\t- шаг', '\t\t- под шагом']));

  v = vault(BASE);
  wrote(r, v, ['move', 'Дальняя', 'week']);
  assert.equal(read(v), edited([11, 1], [4, 0, '- [ ] Дальняя ➕ 2026-12-22']));

  v = vault(BASE);
  same(r, v, ['move', 'Вторая', 'Week:']);
  same(r, v, ['move', 'Дальняя', 'week+']);
  assert.match(refuse(r, v, ['move', 'Вторая', 'someday'], 1), /Week\+/);
  refuse(r, v, ['move', 'Старая', 'week+'], 1);
});

each('спецсимволы доезжают буквально', (r) => {
  const nasty = 'Код `a` $HOME ${x} \\n \\ "в кавычках" \'в одинарных\' & && [x] * ? %PATH% ! | <тег> = ;';
  const v = vault(lines('# Week:', '- [ ] a'));
  wrote(r, v, ['add', nasty, '--sub', nasty]);
  wrote(r, v, ['sub', nasty, `Статус: ${nasty}`]);
  assert.equal(read(v), lines('# Week:', `- [ ] ${nasty} ➕ 2026-12-27`, `\t- Статус: ${nasty}`, `\t- ${nasty}`, '- [ ] a'));
  ok(r, v, ['show', nasty]);
  wrote(r, v, ['close', nasty]);
});

each('CRLF, BOM и отсутствие последнего перевода строки сохраняются', (r) => {
  const src = '\ufeff---\r\nx: 1\r\n---\r\n# Week:\r\n- [ ] a\r\n\t- s\r\n- [ ] b\r\n# Week+\r\n- [ ] c';
  let v = vault(src);
  wrote(r, v, ['close', 'c']);
  assert.equal(read(v),
    '\ufeff---\r\nx: 1\r\n---\r\n# Week:\r\n- [x] c ✅ 2026-12-27\r\n- [ ] a\r\n\t- s\r\n- [ ] b\r\n# Week+');
  v = vault(src);
  wrote(r, v, ['sub', 'c', 'новый']);
  assert.equal(read(v), `${src}\r\n\t- новый`);
  v = vault(src);
  wrote(r, v, ['add', 'd', '--to', 'week+']);
  assert.equal(read(v), `${src}\r\n- [ ] d ➕ 2026-12-27`);

  // задача первой строкой файла с BOM: BOM остаётся в начале
  v = vault('\ufeff- [ ] a\n# Week:\n- [ ] b\n');
  wrote(r, v, ['close', 'a']);
  assert.equal(read(v), '\ufeff# Week:\n- [x] a ✅ 2026-12-27\n- [ ] b\n');
});

each('запись не трогает frontmatter', (r) => {
  const v = vault(SAMPLE);
  wrote(r, v, ['add', 'Новая']);
  const out = SAMPLE.replace('- [ ] Обновить Прайс', '- [ ] Новая ➕ 2026-12-27\n- [ ] Обновить Прайс');
  assert.equal(read(v), out);
  refuse(r, v, ['close', 'внутри frontmatter'], 1);
});

// Писатели одновременно: каждый добавляет свою задачу, потеряться не должна ни одна.
async function addAtOnce(writers) {
  const v = vault(lines('# Week:'));
  const names = ['раз', 'два', 'три', 'четыре'];
  await Promise.all(names.map((name, i) => new Promise((resolve, reject) => {
    const r = writers[i % writers.length];
    execFile(r.cmd, r.argv(v, ['add', name]), r.options(v), (err, stdout, stderr) =>
      (err ? reject(new Error(`${r.label} ${name}: ${stderr}`)) : resolve()));
  })));
  for (const name of names) assert.match(read(v), new RegExp(`^- \\[ \\] ${name} `, 'm'));
  assert.deepEqual(leftovers(v), []);
}

each('параллельные add не теряют задачи', (r) => addAtOnce([r]));

for (const ps of runners.slice(1)) {
  test(`bash и ${ps.label}: параллельные add не теряют задачи`, { skip: ps.skip }, () => addAtOnce([runners[0], ps]));
}

// Замок бывает двух видов: файл (tasks.sh и tasks.ps1) и каталог (старые tasks.sh
// на том же общем tasks.md).
const LOCKS = { файл: (p) => writeFileSync(p, ''), каталог: (p) => mkdirSync(p) };
const minutesAgo = (p) => {
  const old = new Date(Date.now() - 10 * 60 * 1000);
  utimesSync(p, old, old);
};

each('замок: чужой ждёт и отказывает, старше минуты - снимается', (r) => {
  for (const [kind, make] of Object.entries(LOCKS)) {
    const v = vault(BASE);
    const lock = join(v, '.tasks.md.lock');
    make(lock);
    assert.match(fail(r, v, ['add', 'x'], 1), /занят/, kind);
    assert.ok(existsSync(lock), `${kind}: чужой замок сняли`);
    minutesAgo(lock);
    wrote(r, v, ['add', 'x']);
    assert.deepEqual(leftovers(v), [], kind);
  }
});

each('замок: старый снимает только взявший .break - свежий чужой не снесут', (r) => {
  for (const [kind, make] of Object.entries(LOCKS)) {
    const v = vault(BASE);
    const lock = join(v, '.tasks.md.lock');
    make(lock);
    minutesAgo(lock);
    make(`${lock}.break`); // другой писатель снимает прямо сейчас
    assert.match(fail(r, v, ['add', 'x'], 1), /занят/, kind);
    assert.ok(existsSync(lock), `${kind}: сняли замок без .break`);
    minutesAgo(`${lock}.break`); // тот писатель упал
    wrote(r, v, ['add', 'x']);
    assert.deepEqual(leftovers(v), [], kind);
  }
});

// mkdir из uutils при гонке отдаёт успех двоим, поэтому замок на него не опирается.
test('bash: замок не зависит от mkdir', (t) => {
  if (process.platform === 'win32') return t.skip('подмена mkdir через PATH - только на Unix');
  const bin = tempDir();
  writeFileSync(join(bin, 'mkdir'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const v = vault(BASE);
  writeFileSync(join(v, '.tasks.md.lock'), '');
  const res = runners[0].run(v, ['add', 'x'], { env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stderr, /занят/);
});

each('временный файл с угадываемым именем не подсунуть', (r, t) => {
  if (process.platform === 'win32') return t.skip('симлинк на файл в Windows требует прав');
  const v = vault(BASE);
  const victim = join(tempDir(), 'victim');
  writeFileSync(victim, 'не трогать');
  symlinkSync(victim, join(v, '.tasks.md.tmp'));
  ok(r, v, ['add', 'x']);
  assert.equal(readFileSync(victim, 'utf8'), 'не трогать');
});

each('sub с табом - глубже родителя с любым отступом', (r) => {
  const eight = ' '.repeat(8);
  const v = vault(lines('# Week:', '- [ ] a', `${eight}- родитель`));
  wrote(r, v, ['sub', 'a', '\tглубже']);
  assert.equal(read(v), lines('# Week:', '- [ ] a', `${eight}- родитель`, `${eight}\t- глубже`));
  // есть вложенные - новый с их отступом
  const w = vault(lines('# Week:', '- [ ] a', '    - родитель', `${eight}- первый`));
  wrote(r, w, ['sub', 'a', '\tвторой']);
  assert.equal(read(w), lines('# Week:', '- [ ] a', '    - родитель', `${eight}- первый`, `${eight}- второй`));
});

each('после записи зовётся gen-tasks-json, его ошибка не влияет', (r) => {
  const v = vault(BASE);
  mkdirSync(join(v, '.claude'));
  const gen = join(v, '.claude', 'gen-tasks-json.cjs');
  copyFileSync(join(REPO, '.claude', 'gen-tasks-json.cjs'), gen);
  wrote(r, v, ['add', 'x']);
  assert.equal(JSON.parse(readFileSync(join(v, 'files', 'tasks.json'), 'utf8')).open, 4);
  writeFileSync(gen, 'process.stderr.write("boom"); process.exit(1);\n');
  wrote(r, v, ['add', 'y']);
});

each('tasks.md-симлинк остаётся симлинком', (r, t) => {
  if (process.platform === 'win32') return t.skip('симлинк на файл в Windows требует прав');
  const v = vault(null);
  const real = join(tempDir(), 'real.md');
  writeFileSync(real, BASE);
  symlinkSync(real, join(v, 'tasks.md'));
  const { ino } = statSync(real);
  wrote(r, v, ['add', 'x']);
  assert.ok(lstatSync(join(v, 'tasks.md')).isSymbolicLink());
  assert.notEqual(statSync(real).ino, ino, 'цель переписана поверх, а не заменена атомарно');
  assert.match(readFileSync(real, 'utf8'), /- \[ \] x /);

  // замок - рядом с целью: два вольта с общим tasks.md исключают друг друга
  mkdirSync(join(dirname(real), '.tasks.md.lock'));
  assert.match(fail(r, v, ['add', 'y'], 1), /занят/);
});

// Чужой писатель (редактор, синк) замка не берёт: подменяем awk так, чтобы он
// дописывал в tasks.md сразу после чтения - один раз или на каждой попытке.
test('bash: tasks.md изменили во время записи - повтор, потом отказ', (t) => {
  if (process.platform === 'win32') return t.skip('подмена awk через PATH - только на Unix');
  const bash = runners[0];
  const realAwk = execFileSync('sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).trim();
  const bin = tempDir();
  writeFileSync(join(bin, 'awk'), [
    '#!/bin/sh', '"$REAL_AWK" "$@" || exit $?', 'if [ -n "$CUT" ]; then : > "$TL_OUT"; exit 0; fi',
    'if [ -n "$EVERY" ] || [ ! -f "$MARK" ]; then : > "$MARK"; echo "- [ ] чужая" >> "$TARGET"; fi', '',
  ].join('\n'), { mode: 0o755 });
  const env = (v, extra) => ({
    PATH: `${bin}:${process.env.PATH}`, REAL_AWK: realAwk, MARK: join(bin, 'mark'), TARGET: join(v, 'tasks.md'), ...extra,
  });

  let v = vault(lines('# Week:'));
  wrote(bash, v, ['add', 'своя'], { env: env(v) });
  assert.equal(read(v), lines('# Week:', '- [ ] своя ➕ 2026-12-27', '- [ ] чужая'));

  v = vault(lines('# Week:'));
  const res = bash.run(v, ['add', 'своя'], { env: env(v, { EVERY: '1' }) });
  assert.equal(res.status, 1, res.stderr);
  assert.equal(read(v), lines('# Week:', ...Array(3).fill('- [ ] чужая')));
  assert.deepEqual(leftovers(v), []);

  // временный файл записан не целиком (кончился диск) - tasks.md не заменяется
  v = vault(lines('# Week:', '- [ ] цела'));
  const cut = bash.run(v, ['add', 'своя'], { env: env(v, { CUT: '1', MARK: join(bin, 'mark') }) });
  assert.equal(cut.status, 1, cut.stderr);
  assert.equal(read(v), lines('# Week:', '- [ ] цела'));
  assert.deepEqual(leftovers(v), []);
});

// ---- Группы: «## <название>» внутри раздела ----

const GROUPED = [
  '# Week:',                      // 1
  '- [x] z ✅ 2026-12-01',        // 2
  '- [ ] a',                      // 3
  '## Сад',                       // 4
  '- [ ] b',                      // 5
  '- [ ] c',                      // 6
  '## Дом',                       // 7
  '# Week+',                      // 8
  '- [ ] p',                      // 9
  '## Сад',                       // 10
  '- [ ] q',                      // 11
];
const N = '- [ ] n ➕ 2026-12-27';

// GROUPED с заменой, как edited().
function regrouped(...changes) {
  const out = [...GROUPED];
  for (const [at, drop, ...add] of changes.sort((x, y) => y[0] - x[0])) out.splice(at - 1, drop, ...add);
  return lines(...out);
}

// Команда на свежем GROUPED: новый файл - GROUPED с указанными заменами.
function onGrouped(r, args, ...changes) {
  const v = vault(lines(...GROUPED));
  const out = wrote(r, v, args);
  assert.equal(read(v), regrouped(...changes), args.join(' '));
  return out;
}

each('группы: add без группы - выше первого ##', (r) => {
  onGrouped(r, ['add', 'n'], [3, 0, N]);
  onGrouped(r, ['add', 'n', '--end'], [4, 0, N]);

  // открытых без группы нет - после закрытых; нет никаких - под заголовок
  let v = vault(lines('# Week:', '- [x] z', '## Сад', '- [ ] b'));
  wrote(r, v, ['add', 'n']);
  assert.equal(read(v), lines('# Week:', '- [x] z', N, '## Сад', '- [ ] b'));
  v = vault(lines('# Week:', '## Сад', '- [ ] b'));
  wrote(r, v, ['add', 'n']);
  assert.equal(read(v), lines('# Week:', N, '## Сад', '- [ ] b'));
});

each('группы: add --to <раздел>/<группа>', (r) => {
  onGrouped(r, ['add', 'n', '--to', 'week/Сад'], [5, 0, N]);
  onGrouped(r, ['add', 'n', '--to', 'week/Сад', '--end'], [7, 0, N]);
  onGrouped(r, ['add', 'n', '--to', 'week/Дом'], [8, 0, N]);
  onGrouped(r, ['add', 'n', '--to', 'week+/Сад'], [12, 0, N]);
  onGrouped(r, ['add', 'n', '--to', 'week+'], [10, 0, N]);
});

each('группы: нет группы или раздела - код 1 со списком', (r) => {
  const v = vault(lines(...GROUPED));
  const err = refuse(r, v, ['add', 'n', '--to', 'week/Нет'], 1);
  assert.match(err, /## Сад\n## Дом\n/);
  assert.match(refuse(r, v, ['add', 'n', '--to', 'Нет/Сад'], 1), /# Week\+/);
  assert.match(refuse(r, v, ['move', 'a', 'week+/Дом'], 1), /## Сад/);
  refuse(r, vault(BASE), ['add', 'n', '--to', 'week/Сад'], 1);
});

each('группы: move - в группу и из неё, уже там - без записи', (r) => {
  onGrouped(r, ['move', 'c', 'week'], [6, 1], [3, 0, '- [ ] c']);
  onGrouped(r, ['move', 'b', 'week/Дом'], [5, 1], [8, 0, '- [ ] b']);
  onGrouped(r, ['move', 'a', 'week+/Сад'], [3, 1], [12, 0, '- [ ] a']);
  onGrouped(r, ['move', 'q', 'week+'], [11, 1], [10, 0, '- [ ] q']);

  const v = vault(lines(...GROUPED));
  assert.equal(same(r, v, ['move', 'b', 'week/Сад']), '5: - [ ] b\n');
  same(r, v, ['move', 'a', 'week']);
  same(r, v, ['move', 'q', 'week+/Сад']);
});

each('группы: close - к закрытым без группы', (r) => {
  assert.equal(onGrouped(r, ['close', 'b'], [5, 1], [3, 0, '- [x] b ✅ 2026-12-27']),
    '3: - [x] b ✅ 2026-12-27\n');
  onGrouped(r, ['close', 'q'], [11, 1], [3, 0, '- [x] q ✅ 2026-12-27']);

  // отмеченная руками прямо в группе тоже уезжает
  const v = vault(lines('# Week:', '- [ ] a', '## Сад', '- [x] b ✅ 2026-12-01'));
  wrote(r, v, ['close', 'b']);
  assert.equal(read(v), lines('# Week:', '- [x] b ✅ 2026-12-01', '- [ ] a', '## Сад'));

  // открытых без группы нет - после закрытых, а не перед первой открытой в группе
  const w = vault(lines('# Week:', '- [x] z', '## Сад', '- [ ] b', '- [ ] c'));
  wrote(r, w, ['close', 'c']);
  assert.equal(read(w), lines('# Week:', '- [x] z', '- [x] c ✅ 2026-12-27', '## Сад', '- [ ] b'));
});

each('группы: list показывает ##', (r) => {
  assert.equal(ok(r, vault(lines(...GROUPED)), ['list']), lines(
    '1: # Week:',
    '3: - [ ] a',
    '4: ## Сад',
    '5: - [ ] b',
    '6: - [ ] c',
    '7: ## Дом',
    '8: # Week+',
    '9: - [ ] p',
    '10: ## Сад',
    '11: - [ ] q',
  ));
});

each('группы: ## в подпункте, тексте задачи и frontmatter - не группа', (r) => {
  const src = lines('---', '## Мнимая', '---', '# Week:', '- [ ] a ## Мнимая', '\t## Мнимая', '- [ ] b');
  const v = vault(src);
  refuse(r, v, ['add', 'n', '--to', 'week/Мнимая'], 1);
  assert.equal(ok(r, v, ['list']), lines('4: # Week:', '5: - [ ] a ## Мнимая', '7: - [ ] b'));
  wrote(r, v, ['add', 'n', '--end']);
  assert.equal(read(v), `${src}${N}\n`);
});

each('группы: пробел и регистр в названии, «/» в разделе, CRLF', (r) => {
  let v = vault('# Week:\r\n## Мой сад:\r\n- [ ] b\r\n');
  wrote(r, v, ['add', 'n', '--to', 'Week/мой САД']);
  assert.equal(read(v), `# Week:\r\n## Мой сад:\r\n${N}\r\n- [ ] b\r\n`);

  // раздел с «/» в названии ищется целиком; группа - всё после первого «/»
  v = vault(lines('# A/B', '# Week:', '## C/D'));
  wrote(r, v, ['add', 'n', '--to', 'A/B']);
  assert.equal(read(v), lines('# A/B', N, '# Week:', '## C/D'));
  wrote(r, v, ['add', 'm', '--to', 'week/C/D']);
  assert.equal(read(v), lines('# A/B', N, '# Week:', '## C/D', '- [ ] m ➕ 2026-12-27'));
});
