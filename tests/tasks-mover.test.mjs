import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { REPO } from '../scripts/lib/repo.mjs';

// main.js плагина — CommonJS с require('obsidian'), которого вне Obsidian нет.
// Грузим его в песочнице с заглушками модулей и берём чистые функции,
// которые плагин выставляет на module.exports.
function loadPlugin(obsidian = {}, globals = {}) {
  const src = readFileSync(join(REPO, '.obsidian', 'plugins', 'tasks-mover', 'main.js'), 'utf8');
  const stub = new Proxy(obsidian, { get: (o, k) => o[k] ?? class {} });
  const module = { exports: {} };
  const require = (id) => {
    if (id === 'obsidian') return stub;
    throw new Error(`no module ${id} in tests`); // @codemirror/* — плагин обязан пережить отсутствие
  };
  vm.runInNewContext(src, { module, exports: module.exports, require, URL, ...globals }); // URL — глобальный в Obsidian
  return module.exports;
}

const plugin = loadPlugin();
const { parseSessionLine, parseSessionText, isReportFile, moveTaskMode } = plugin;
// результат из песочницы vm — объекты другого realm; deepStrictEqual сверяет
// прототипы, поэтому переводим в обычный JSON
const copyToMain = (lines, i) => JSON.parse(JSON.stringify(plugin.copyToMain(lines, i)));

test('tasks-mover: строка «- Сессия <имя>» распознаётся, имя — первый токен', () => {
  const cases = [
    ['\t- Сессия demo-cve-0101', 'demo-cve-0101'],
    ['\t- Сессия └child-prepare', '└child-prepare'],
    ['\t- Сессия someone-tg-2026-11-17', 'someone-tg-2026-11-17'],
    ['\t\t- Сессия 0b7c2e1a-4f3d-4c8e-9a6b-123456789abc (Разбор задачи)', '0b7c2e1a-4f3d-4c8e-9a6b-123456789abc'],
    ['    * Сессия some_user_name-tg-2026-11-15', 'some_user_name-tg-2026-11-15'],
    ['- Сессия top-level', 'top-level'],
  ];
  for (const [line, name] of cases) {
    const s = parseSessionLine(line);
    assert.ok(s, line);
    assert.equal(s.name, name, line);
    assert.equal(line.slice(s.from, s.to), name, `диапазон имени: ${line}`);
  }
});

test('tasks-mover: прочие строки не считаются сессией', () => {
  for (const line of [
    '\t- Сессии nginx',
    '\t- Сессия',
    '\t- Сессия   ',
    '\t- [ ] Сессия nginx',
    '\t- текст Сессия nginx',
    'Сессия nginx',
    '- [ ] Задача ➕ 2026-11-20',
  ]) {
    assert.equal(parseSessionLine(line), null, line);
  }
});

test('tasks-mover: текст пункта в режиме чтения', () => {
  const s = parseSessionText('Сессия pf-inbox-head (заголовок)');
  assert.equal(s.name, 'pf-inbox-head');
  assert.equal('Сессия pf-inbox-head (заголовок)'.slice(s.from, s.to), 'pf-inbox-head');
  assert.equal(parseSessionText('Сессии нет'), null);
});

// ---- копирование пункта в «## Главное» -------------------------------------

test('tasks-mover: isReportFile — недельный и месячный отчёт да, прочее нет', () => {
  assert.equal(isReportFile('Log/Reports/2026-12-02.md', 'Log/Reports'), true);
  assert.equal(isReportFile('Log/Reports/2026-12.md', 'Log/Reports/'), true);
  assert.equal(isReportFile('Log/Reports/2026-12.md', '/Log/Reports/'), true);
  assert.equal(isReportFile('Log/Reports/notes.md', 'Log/Reports'), false);
  assert.equal(isReportFile('Log/Reports/2026/2026-12-02.md', 'Log/Reports'), true); // отчёты по годам
  assert.equal(isReportFile('Log/2026/12/2026-12-02.md', 'Log/Reports'), false);
  assert.equal(isReportFile('Log/ReportsOld/2026-12-02.md', 'Log/Reports'), false);
  assert.equal(isReportFile('tasks.md', 'Log/Reports'), false);
});

test('tasks-mover: файлы задач по-прежнему идут в перенос, отчёт — в копирование', () => {
  const f = path => ({ path, name: path.split('/').pop() });
  for (const name of ['tasks.md', 'projects.md', 'tasks-future.md', 'tasks-snoozed.md', 'tasks-recurring.md', 'ideas.md']) {
    assert.equal(moveTaskMode(f(name), 'Log/Reports'), 'move', name);
    assert.equal(moveTaskMode(f(name), ''), 'move', `${name}, пустая папка отчётов`);
  }
  assert.equal(moveTaskMode(f('Log/Reports/2026-12-02.md'), 'Log/Reports'), 'report');
  assert.equal(moveTaskMode(f('Log/Reports/2026-12.md'), 'Log/Reports'), 'report');
  assert.equal(moveTaskMode(f('Log/2026/12/2026-12-02.md'), 'Log/Reports'), null);
  assert.equal(moveTaskMode(f('Notes/x.md'), 'Log/Reports'), null);
  assert.equal(moveTaskMode(null, 'Log/Reports'), null);
});

const REPORT = [
  '# Еженедельный отчёт 2026-12-02', // 0
  '',                                // 1
  '<!-- weekly-report:start -->',    // 2
  '## Главное',                      // 3
  '- A',                             // 4
  '',                                // 5
  '## Сделал',                       // 6
  '',                                // 7
  '#### X',                          // 8
  '- B',                             // 9
  '\t- детали B',                    // 10
  '- [x] C',                         // 11
  '1. D',                            // 12
  '- A  ',                           // 13
  '<!-- weekly-report:end -->',      // 14
];

test('tasks-mover: copyToMain — пункт добавляется в конец Главного без подпунктов', () => {
  const r = copyToMain(REPORT, 9);
  assert.deepEqual(r.lines, [...REPORT.slice(0, 5), '- B', ...REPORT.slice(5)]);
  assert.equal(r.at, 5);
  assert.deepEqual(r.insert, ['- B']);
});

test('tasks-mover: copyToMain — подпункт копируется как пункт нулевого уровня', () => {
  const r = copyToMain(REPORT, 10);
  assert.deepEqual(r.lines, [...REPORT.slice(0, 5), '- детали B', ...REPORT.slice(5)]);
});

test('tasks-mover: copyToMain — чекбокс и номер снимаются', () => {
  assert.equal(copyToMain(REPORT, 11).lines[5], '- C');
  assert.equal(copyToMain(REPORT, 12).lines[5], '- D');
});

test('tasks-mover: copyToMain — дубль без учёта пробелов, строки без изменений', () => {
  const copy = REPORT.slice();
  assert.deepEqual(copyToMain(copy, 13), { error: 'duplicate' });
  assert.deepEqual(copy, REPORT);
});

test('tasks-mover: copyToMain — курсор в Главном', () => {
  assert.deepEqual(copyToMain(REPORT, 4), { error: 'in-main' });
  assert.deepEqual(copyToMain(REPORT, 3), { error: 'not-list' }); // сам заголовок
});

test('tasks-mover: copyToMain — курсор не на пункте списка', () => {
  for (const i of [0, 1, 2, 6, 7, 8, 14]) assert.deepEqual(copyToMain(REPORT, i), { error: 'not-list' }, String(i));
  assert.deepEqual(copyToMain(['---', 'tags:', '  - x', '---', '# T', '- y'], 2), { error: 'not-list' }, 'frontmatter');
  assert.deepEqual(copyToMain(['# T', '- '], 1), { error: 'not-list' }, 'пустой пункт');
});

test('tasks-mover: copyToMain — несколько пунктов и пустое Главное', () => {
  const many = ['## Главное', '', '- A', '\t- a1', '- E', '', '## Сделал', '- B'];
  assert.deepEqual(copyToMain(many, 7).lines, ['## Главное', '', '- A', '\t- a1', '- E', '- B', '', '## Сделал', '- B']);
  const empty = ['## Главное', '', '## Сделал', '- B'];
  assert.deepEqual(copyToMain(empty, 3).lines, ['## Главное', '- B', '', '## Сделал', '- B']);
  const tight = ['## Главное', '## Сделал', '- B'];
  assert.deepEqual(copyToMain(tight, 2).lines, ['## Главное', '- B', '', '## Сделал', '- B']);
  const atEnd = ['## Сделал', '- B', '## Главное', '- A'];
  assert.deepEqual(copyToMain(atEnd, 1).lines, ['## Сделал', '- B', '## Главное', '- A', '- B']);
});

test('tasks-mover: copyToMain — нет Главного, создаётся перед ## Сделал', () => {
  const lines = ['# Отчёт', '', '<!-- weekly-report:start -->', '## Сделал', '- B', '<!-- weekly-report:end -->'];
  const r = copyToMain(lines, 4);
  assert.deepEqual(r.lines, ['# Отчёт', '', '<!-- weekly-report:start -->', '## Главное', '- B', '', '## Сделал', '- B', '<!-- weekly-report:end -->']);
  assert.equal(r.at, 3);
  assert.deepEqual(r.insert, ['## Главное', '- B', '']);
});

test('tasks-mover: copyToMain — нет Сделал: после маркера start; нет маркера: после первого # ', () => {
  const marker = ['# Отчёт', '<!-- weekly-report:start -->', '## Итоги', '- B'];
  assert.deepEqual(copyToMain(marker, 3).lines,
    ['# Отчёт', '<!-- weekly-report:start -->', '## Главное', '- B', '', '## Итоги', '- B']);
  const h1 = ['# Отчёт', '', '## Итоги', '- B'];
  assert.deepEqual(copyToMain(h1, 3).lines, ['# Отчёт', '', '## Главное', '- B', '', '## Итоги', '- B']);
  const bare = ['- B'];
  assert.deepEqual(copyToMain(bare, 0).lines, ['## Главное', '- B', '', '- B']);
});

// ---- свёрнутость при переносе ------------------------------------------------

const foldsInBlock = (...a) => JSON.parse(JSON.stringify(plugin.foldsInBlock(...a)));
const foldInfoAfterInsert = (...a) => JSON.parse(JSON.stringify(plugin.foldInfoAfterInsert(...a)));

test('tasks-mover: foldsInBlock — складки блока относительно его начала', () => {
  const folds = [{ from: 0, to: 20 }, { from: 2, to: 4 }, { from: 5, to: 9 }, { from: 6, to: 7 }, { from: 10, to: 12 }];
  assert.deepEqual(foldsInBlock(folds, 5, 10), [{ from: 0, to: 4 }, { from: 1, to: 2 }], 'соседи и заголовок не берутся');
  assert.deepEqual(foldsInBlock([{ from: 5, to: 11 }], 5, 10), [{ from: 0, to: 4 }], 'хвост за блоком обрезан');
  assert.deepEqual(foldsInBlock(folds, 13, 15), [], 'развёрнутая задача');
});

test('tasks-mover: foldInfoAfterInsert — старые складки сдвинуты, новая добавлена', () => {
  const info = { folds: [{ from: 0, to: 9 }, { from: 1, to: 3 }, { from: 4, to: 6 }], lines: 10 };
  assert.deepEqual(foldInfoAfterInsert(info, 10, 4, 2, [{ from: 0, to: 1 }]), {
    folds: [{ from: 0, to: 11 }, { from: 1, to: 3 }, { from: 4, to: 5 }, { from: 6, to: 8 }],
    lines: 12,
  });
  assert.deepEqual(foldInfoAfterInsert(null, 10, 4, 2, [{ from: 0, to: 1 }]), { folds: [{ from: 4, to: 5 }], lines: 12 });
  assert.deepEqual(foldInfoAfterInsert({ ...info, lines: 11 }, 10, 4, 2, []), { folds: [], lines: 12 }, 'устаревшая запись');
});

// ---- «Сделать задачу» ---------------------------------------------------------

const { isOpenTopTask, findTaskSession, taskDoPrompt } = plugin;
const taskDoTarget = (o) => {
  const r = plugin.taskDoTarget(o);
  return r === null ? null : JSON.parse(JSON.stringify(r));
};

const TASKS = [
  '# Week:',                                  // 0
  '- [ ] Задача A ➕ 2026-12-01',             // 1
  '\t- Сессия first-a',                       // 2
  '\t- детали',                               // 3
  '\t\t- Сессия second-a (заголовок)',        // 4
  '- [ ] Задача B ➕ 2026-12-02',             // 5
  '\t- [ ] подзадача B',                      // 6
  '- [x] Задача C ✅ 2026-12-03',             // 7
  '\t- Сессия done-c',                        // 8
  '- [ ] Задача D',                           // 9
  '\t- Сессия d',                             // 10
];

test('tasks-mover: isOpenTopTask — только открытая задача нулевого уровня', () => {
  assert.equal(isOpenTopTask('- [ ] A'), true);
  for (const line of ['- [x] A', '- [X] A', '\t- [ ] A', '  - [ ] A', '- A', '', 'Сессия x']) {
    assert.equal(isOpenTopTask(line), false, line);
  }
});

test('tasks-mover: findTaskSession — последняя сессия в блоке задачи', () => {
  assert.equal(findTaskSession(TASKS, 1), 'second-a');
  assert.equal(findTaskSession(TASKS, 3), 'second-a', 'курсор на подпункте — тот же блок');
  assert.equal(findTaskSession(TASKS, 5), null, 'сессия соседней задачи не берётся');
  assert.equal(findTaskSession(TASKS, 9), 'd', 'блок у конца файла');
  assert.equal(findTaskSession(TASKS, 0), null, 'не задача');
});

test('tasks-mover: taskDoPrompt — без чекбокса и маркеров Tasks', () => {
  const tail = ', без prepare-task, /sess2task';
  assert.equal(taskDoPrompt('- [ ] Сделать X ➕ 2026-12-01 📅 2026-12-10'), '/do-task Сделать X' + tail);
  assert.equal(taskDoPrompt('- [ ] Сделать ➕ 2026-12-01 X  '), '/do-task Сделать X' + tail);
  assert.equal(taskDoPrompt('- [ ] A ✅ 2026-12-03'), '/do-task A' + tail);
  assert.equal(taskDoPrompt('- [ ] [[Ссылка]] и https://x.y/z'), '/do-task [[Ссылка]] и https://x.y/z' + tail);
  assert.equal(taskDoPrompt('- [ ]  ➕ 2026-12-01'), '', 'только маркеры — промпта нет');
});

test('tasks-mover: taskDoPrompt — хвосты режимов', () => {
  const line = '- [ ] Сделать X ➕ 2026-12-01 📅 2026-12-10';
  assert.equal(taskDoPrompt(line, 'simple'), '/do-task Сделать X, без prepare-task, /sess2task');
  assert.equal(taskDoPrompt(line, 'complex'), '/do-task Сделать X, /head-session autoclose background, /sess2task');
  assert.equal(taskDoPrompt(line, 'autopilot'), '/do-task Сделать X, /head-session ap autoclose background, /sess2task');
  assert.equal(taskDoPrompt(line, 'brainstorm-autopilot'), '/do-task Сделать X, /brainstorming, /head-session ap autoclose background, /sess2task');
  assert.equal(taskDoPrompt(line), taskDoPrompt(line, 'simple'), 'без режима — простой');
  assert.equal(taskDoPrompt(line, 'nope'), '', 'неизвестный режим');
});

test('tasks-mover: taskDoTarget — когда пункт есть и что делает', () => {
  const base = { fileName: 'tasks.md', lines: TASKS, alive: true, projectCwd: '/vault' };
  assert.deepEqual(taskDoTarget({ ...base, idx: 1 }), { kind: 'session', name: 'second-a' });
  assert.deepEqual(taskDoTarget({ ...base, idx: 1, projectCwd: '' }), { kind: 'session', name: 'second-a' },
    'сессия есть — projectCwd не нужен');
  const fresh = taskDoTarget({ ...base, idx: 5 });
  assert.deepEqual({ ...fresh, modes: fresh.modes.map(({ id, title, prompt }) => ({ id, title, prompt })) }, {
    kind: 'new',
    modes: [
      { id: 'simple', title: 'Простая задача', prompt: '/do-task Задача B, без prepare-task, /sess2task' },
      { id: 'complex', title: 'Сложная задача', prompt: '/do-task Задача B, /head-session autoclose background, /sess2task' },
      { id: 'autopilot', title: 'Автопилот', prompt: '/do-task Задача B, /head-session ap autoclose background, /sess2task' },
      { id: 'brainstorm-autopilot', title: 'Brainstorming + Автопилот', prompt: '/do-task Задача B, /brainstorming, /head-session ap autoclose background, /sess2task' },
    ],
  }, 'нет сессии — подменю режимов по порядку');
  assert.equal(taskDoTarget({ ...base, idx: 1 }).modes, undefined, 'есть сессия — без режимов');
  assert.deepEqual(fresh.modes.map(m => [m.nameText, m.nameHead]),
    [['Задача B', false], ['Задача B', true], ['Задача B', true], ['Задача B', true]],
    'имя — по тексту задачи без префикса и хвоста, -head у режимов с /head-session');
  assert.deepEqual(fresh.modes.map(m => m.background), [false, true, true, true],
    'окно скрыто у режимов со словом background');

  const dated = taskDoTarget({ ...base, lines: ['- [ ] Задача E ➕ 2026-12-01 📅 2026-12-10'], idx: 0 });
  assert.deepEqual(dated.modes.map(m => m.prompt), [
    '/do-task Задача E, без prepare-task, /sess2task',
    '/do-task Задача E, /head-session autoclose background, /sess2task',
    '/do-task Задача E, /head-session ap autoclose background, /sess2task',
    '/do-task Задача E, /brainstorming, /head-session ap autoclose background, /sess2task',
  ], 'даты ➕/📅 вырезаны во всех режимах');

  assert.equal(taskDoTarget({ ...base, idx: 5, projectCwd: '' }), null, 'нет сессии и нет cwd');
  assert.equal(taskDoTarget({ ...base, idx: 5, projectCwd: '   ' }), null, 'cwd из пробелов');
  assert.equal(taskDoTarget({ ...base, idx: 6 }), null, 'подзадача');
  assert.equal(taskDoTarget({ ...base, idx: 2 }), null, 'строка сессии, не задачи');
  assert.equal(taskDoTarget({ ...base, idx: 7 }), null, 'закрытая задача');
  assert.equal(taskDoTarget({ ...base, idx: 1, alive: false }), null, 'w11m не отвечает');
  assert.equal(taskDoTarget({ ...base, idx: 1, fileName: 'tasks-future.md' }), null, 'не tasks.md');
  assert.equal(taskDoTarget({ ...base, lines: ['- [ ] ➕ 2026-12-01'], idx: 0 }), null, 'пустой промпт');
});

test('tasks-mover: w11mRootUrl — корень сервера из sessionOpenUrl', () => {
  assert.equal(plugin.w11mRootUrl('http://127.0.0.1:9722/claude-wt/session-open'), 'http://127.0.0.1:9722/');
  assert.equal(plugin.w11mRootUrl('https://nb.example:8443/x?y=1'), 'https://nb.example:8443/');
  assert.equal(plugin.w11mRootUrl('не url'), null);
});

// ---- зеркалирование подзадачи из projects.md --------------------------------

const { projectTitle } = plugin;
const getMoveBlock = (...a) => {
  const r = plugin.getMoveBlock(...a);
  return r === null ? null : JSON.parse(JSON.stringify(r));
};
const shiftFoldsForInsertedLine = (...a) => JSON.parse(JSON.stringify(plugin.shiftFoldsForInsertedLine(...a)));

const PROJECTS = [
  '> Активные проекты',                                   // 0
  '- [ ] Запустить сайт ➕ 2026-09-30',                     // 1
  '\t- Справка проекта',                                  // 2
  '\t\t- Подсправка проекта',                             // 3
  '\t- [ ] Подзадача 1 ➕ 2026-11-17',                    // 4
  '\t\t- Деталь 1',                                       // 5
  '\t\t\t- Глубокая деталь',                              // 6
  '\t- Заметка проекта после подзадачи',                  // 7
  '\t- [ ] Группа этапов',                                // 8
  '\t\t- [ ] Под-подзадача ➕ 2026-12-01',                // 9
  '\t\t\t- Заметка под-подзадачи',                        // 10
  '\t\t- [x] Готовый шаг ✅ 2026-12-02',                  // 11
  '\t- [ ] Одиночная подзадача',                          // 12
  '- [ ] Другой проект ➕ 2026-12-10 📅 2026-12-31',      // 13
  '\t- [ ] Задача с обратной ссылкой',                    // 14
  '\t\t- Проект: [[projects]] (Другой проект)',           // 15
  '\t\t- Деталь',                                         // 16
];

test('tasks-mover: projectTitle — имя проекта без чекбокса и дат', () => {
  assert.equal(projectTitle('- [ ] Проект Альфа ➕ 2026-12-06'), 'Проект Альфа');
  assert.equal(projectTitle('- [x] Запустить сайт ➕ 2026-09-30 📅 2027-01-27 ✅ 2026-12-14'), 'Запустить сайт');
  assert.equal(projectTitle('- [-] Отменённый ❌ 2026-12-13'), 'Отменённый');
  assert.equal(projectTitle('- [ ] ➕ 2026-12-06'), '');
});

test('tasks-mover: getMoveBlock в projects.md — подзадача уровня 1 с детьми и без', () => {
  assert.deepEqual(getMoveBlock(PROJECTS, 4, 'projects.md'), {
    startLine: 4,
    endLine: 7,
    text: [
      '- [ ] Подзадача 1 ➕ 2026-11-17',
      '\t- Проект: [[projects]] (Запустить сайт)',
      '\t- Деталь 1',
      '\t\t- Глубокая деталь',
    ].join('\n') + '\n',
    copy: true,
    backlinkInserted: true,
  });

  assert.deepEqual(getMoveBlock(PROJECTS, 12, 'projects.md'), {
    startLine: 12,
    endLine: 13,
    text: '- [ ] Одиночная подзадача\n\t- Проект: [[projects]] (Запустить сайт)\n',
    copy: true,
    backlinkInserted: true,
  });
});

test('tasks-mover: getMoveBlock в projects.md — обычный подпункт подзадачи достаёт подзадачу', () => {
  assert.deepEqual(getMoveBlock(PROJECTS, 5, 'projects.md'), getMoveBlock(PROJECTS, 4, 'projects.md'));
  assert.deepEqual(getMoveBlock(PROJECTS, 6, 'projects.md'), getMoveBlock(PROJECTS, 4, 'projects.md'));
  assert.deepEqual(getMoveBlock(PROJECTS, 10, 'projects.md'), getMoveBlock(PROJECTS, 9, 'projects.md'));
});

test('tasks-mover: getMoveBlock в projects.md — вложенная под-подзадача и группа', () => {
  assert.deepEqual(getMoveBlock(PROJECTS, 9, 'projects.md'), {
    startLine: 9,
    endLine: 11,
    text: [
      '- [ ] Под-подзадача ➕ 2026-12-01',
      '\t- Проект: [[projects]] (Запустить сайт)',
      '\t- Заметка под-подзадачи',
    ].join('\n') + '\n',
    copy: true,
    backlinkInserted: true,
  });

  assert.deepEqual(getMoveBlock(PROJECTS, 8, 'projects.md'), {
    startLine: 8,
    endLine: 12,
    text: [
      '- [ ] Группа этапов',
      '\t- Проект: [[projects]] (Запустить сайт)',
      '\t- [ ] Под-подзадача ➕ 2026-12-01',
      '\t\t- Заметка под-подзадачи',
      '\t- [x] Готовый шаг ✅ 2026-12-02',
    ].join('\n') + '\n',
    copy: true,
    backlinkInserted: true,
  });
});

test('tasks-mover: getMoveBlock в projects.md — сам проект и его справка двигают весь проект', () => {
  const whole = {
    startLine: 1,
    endLine: 13,
    text: PROJECTS.slice(1, 13).join('\n') + '\n',
    copy: false,
    backlinkInserted: false,
  };
  assert.deepEqual(getMoveBlock(PROJECTS, 1, 'projects.md'), whole, 'строка проекта');
  assert.deepEqual(getMoveBlock(PROJECTS, 2, 'projects.md'), whole, 'справка проекта');
  assert.deepEqual(getMoveBlock(PROJECTS, 3, 'projects.md'), whole, 'подсправка проекта');
  assert.deepEqual(getMoveBlock(PROJECTS, 7, 'projects.md'), whole, 'заметка проекта после подзадачи');
});

test('tasks-mover: getMoveBlock в projects.md — существующая обратная ссылка не дублируется', () => {
  assert.deepEqual(getMoveBlock(PROJECTS, 14, 'projects.md'), {
    startLine: 14,
    endLine: 17,
    text: [
      '- [ ] Задача с обратной ссылкой',
      '\t- Проект: [[projects]] (Другой проект)',
      '\t- Деталь',
    ].join('\n') + '\n',
    copy: true,
    backlinkInserted: false,
  });
});

test('tasks-mover: getMoveBlock — пробельные и смешанные отступы, пустое имя проекта, не-задачи', () => {
  const spaced = [
    '- [ ] ➕ 2026-12-01',
    '  - [ ] Подзадача на пробелах',
    '    - Деталь',
    '    - [ ] Подчекбокс',
  ];
  assert.deepEqual(getMoveBlock(spaced, 1, 'projects.md'), {
    startLine: 1,
    endLine: 4,
    text: [
      '- [ ] Подзадача на пробелах',
      '\t- Проект: [[projects]]',
      '  - Деталь',
      '  - [ ] Подчекбокс',
    ].join('\n') + '\n',
    copy: true,
    backlinkInserted: true,
  });

  const mixed = [
    '- [ ] Смешанный',
    '    - [ ] Подзадача',
    '\t\t- Деталь на табах',
  ];
  assert.deepEqual(getMoveBlock(mixed, 1, 'projects.md').text,
    '- [ ] Подзадача\n\t- Проект: [[projects]] (Смешанный)\n\t- Деталь на табах\n');

  assert.equal(getMoveBlock(PROJECTS, 0, 'projects.md'), null, 'цитата');
  assert.equal(getMoveBlock(['', '\t- [ ] сирота'], 0, 'projects.md'), null, 'пустая строка');
  assert.equal(getMoveBlock(['- обычный пункт', '\t- [ ] подпункт'], 1, 'projects.md'), null, 'родитель не задача');
  assert.equal(getMoveBlock(PROJECTS, -1, 'projects.md'), null);
  assert.equal(getMoveBlock(PROJECTS, PROJECTS.length, 'projects.md'), null);
});

test('tasks-mover: getMoveBlock вне projects.md — подзадача двигает всю корневую задачу', () => {
  const lines = [
    '# Week:',
    '- [ ] Задача A ➕ 2026-12-01',
    '\t- [ ] Подшаг 1',
    '\t\t- деталь',
    '\t- [ ] Подшаг 2',
  ];
  const expected = {
    startLine: 1,
    endLine: 5,
    text: lines.slice(1, 5).join('\n') + '\n',
    copy: false,
    backlinkInserted: false,
  };
  for (const name of ['tasks.md', 'tasks-future.md', 'ideas.md', 'tasks-snoozed.md']) {
    assert.deepEqual(getMoveBlock(lines, 2, name), expected, `${name}: подчекбокс`);
    assert.deepEqual(getMoveBlock(lines, 3, name), expected, `${name}: деталь подчекбокса`);
  }
});

test('tasks-mover: shiftFoldsForInsertedLine — сдвиг складок после вставки строки ссылки', () => {
  assert.deepEqual(shiftFoldsForInsertedLine([{ from: 0, to: 2 }], 1), [{ from: 0, to: 3 }], 'свёрнута сама подзадача');
  assert.deepEqual(shiftFoldsForInsertedLine([{ from: 1, to: 2 }], 1), [{ from: 2, to: 3 }], 'свёрнут подпункт');
  assert.deepEqual(
    shiftFoldsForInsertedLine([{ from: 0, to: 3 }, { from: 1, to: 2 }], 1),
    [{ from: 0, to: 4 }, { from: 2, to: 3 }],
    'обе складки вместе',
  );
  assert.deepEqual(shiftFoldsForInsertedLine([], 1), []);
});

// ---- секция «# Waiting» -----------------------------------------------------

test('tasks-mover: findInsert — «# Waiting» как отдельная секция между Week и Week+', () => {
  const { findInsert } = plugin;
  const lines = ['# Week:', '- [x] a', '- [ ] b', '\t- b1', '# Waiting', '- [ ] w', '\t- w1', '# Week+', '- [ ] p', '> легенда'];
  assert.equal(findInsert(lines, 'tasks.md', 'Week begin'), 2);
  assert.equal(findInsert(lines, 'tasks.md', 'Week end'), 4);
  assert.equal(findInsert(lines, 'tasks.md', 'Waiting'), 7);
  assert.equal(findInsert(lines, 'tasks.md', 'Week+ end'), 9);
  // пустые секции: задача встаёт под свой заголовок
  assert.equal(findInsert(['# Week:', '- [ ] b', '# Waiting', '# Week+', '- [ ] p'], 'tasks.md', 'Waiting'), 3);
  assert.equal(findInsert(['# Week:', '# Waiting', '- [ ] w', '# Week+'], 'tasks.md', 'Week end'), 1);
  // без секции — как раньше
  assert.equal(findInsert(['# Week:', '- [ ] b', '# Week+', '- [ ] p'], 'tasks.md', 'Week end'), 2);
});

test('tasks-mover: tasksPositions — пункт Waiting есть только при заголовке', () => {
  const positions = headings => JSON.parse(JSON.stringify(plugin.tasksPositions(headings)));
  assert.deepEqual(positions(['Week:', 'Waiting', 'Week+']), ['Week begin', 'Week end', 'Waiting', 'Week+ begin', 'Week+ end']);
  assert.deepEqual(positions(['Week:', 'Week+']), ['Week begin', 'Week end', 'Week+ begin', 'Week+ end']);
});

test('tasks-mover: startTaskSession — просит имя по тексту задачи и скрытый запуск', async () => {
  const sent = [];
  const { startTaskSession } = loadPlugin({ requestUrl: async (r) => { sent.push(JSON.parse(r.body)); return { status: 200 }; } });
  await startTaskSession({ settings: { projectCwd: '/vault' } },
    { id: 'complex', prompt: '/do-task X, /head-session autoclose background, /sess2task', nameText: 'X', nameHead: true, background: true });
  assert.deepEqual(sent, [{
    action: 'terminal-prompt', cwd: '/vault', prompt: '/do-task X, /head-session autoclose background, /sess2task', nameText: 'X', nameHead: true, background: true,
  }]);
});

// ---- альтернативная модель по Ctrl и команда «Сделать задачу» ----------------

const plain = v => JSON.parse(JSON.stringify(v)); // из realm песочницы vm
const MODE = { id: 'simple', title: 'Простая задача', prompt: '/do-task X', nameText: 'X', nameHead: false, background: false };
const NEW_SESSION = 'Сделать: новая сессия';

// плагин с записью POST-запросов и уведомлений; GET (проверка w11m) падает — менеджер «лежит»
function loadSpy(obsidian = {}, globals) {
  const sent = [];
  const notices = [];
  const loaded = loadPlugin({
    requestUrl: async (r) => {
      if (!r.body) throw new Error('down');
      sent.push(JSON.parse(r.body));
      return { status: 200 };
    },
    Notice: class { constructor(text) { notices.push(text); } },
    ...obsidian,
  }, globals);
  return { loaded, sent, notices };
}

function fakeMenu(extra = {}) {
  return {
    items: [],
    addItem(build) {
      const item = {
        setTitle(t) { this.title = t; return this; },
        setDisabled(d) { this.disabled = d; return this; },
        onClick(f) { this.click = f; return this; },
      };
      build(item);
      this.items.push(item);
      return this;
    },
    ...extra,
  };
}

test('tasks-mover: altModelFor — модель только с Ctrl или Cmd', () => {
  const { altModelFor } = plugin;
  assert.equal(altModelFor({ ctrlKey: true }, 'sonnet'), 'sonnet');
  assert.equal(altModelFor({ metaKey: true }, 'sonnet'), 'sonnet');
  for (const evt of [{}, undefined, { shiftKey: true }]) assert.equal(altModelFor(evt, 'sonnet'), '');
  assert.equal(altModelFor({ ctrlKey: true }, '  '), '');
  assert.equal(altModelFor({ ctrlKey: true }, undefined), '');
  assert.equal(altModelFor({ ctrlKey: true }, ' sonnet '), 'sonnet');
});

test('tasks-mover: startTaskSession — model в запросе только когда задана', async () => {
  const { loaded, sent, notices } = loadSpy();
  const host = { settings: { projectCwd: '/vault' } };
  await loaded.startTaskSession(host, MODE, 'sonnet');
  await loaded.startTaskSession(host, MODE);
  await loaded.startTaskSession(host, MODE, '');
  assert.equal(sent[0].model, 'sonnet');
  assert.deepEqual(sent.map(b => 'model' in b), [true, false, false]);
  assert.deepEqual(notices, [`${NEW_SESSION} (sonnet)`, NEW_SESSION, NEW_SESSION]);
});

test('tasks-mover: addTaskDoItems — режимы, подсказка про Ctrl, клик и Ctrl+Enter', async () => {
  const { loaded, sent } = loadSpy();
  const { modes } = loaded.taskDoTarget({ fileName: 'tasks.md', lines: TASKS, idx: 5, alive: true, projectCwd: '/vault' });
  const keys = [];
  const menu = fakeMenu({
    scope: { register: (modifiers, key, run) => keys.push({ modifiers, key, run }) },
    onEnter: evt => menu.items[2].click(evt),
  });
  loaded.addTaskDoItems({ settings: { projectCwd: '/vault', altModel: 'sonnet' } }, menu, modes);
  assert.deepEqual(menu.items.map(i => i.title),
    ['Простая задача', 'Сложная задача', 'Автопилот', 'Brainstorming + Автопилот', 'Ctrl - sonnet']);
  assert.equal(menu.items[4].disabled, true);

  await menu.items[1].click({ ctrlKey: true });
  await menu.items[1].click({});
  assert.equal(sent[0].model, 'sonnet');
  assert.equal('model' in sent[1], false);

  assert.deepEqual(plain(keys.map(k => [k.modifiers, k.key])), [[['Mod'], 'Enter']]);
  await keys[0].run({ ctrlKey: true });
  assert.deepEqual([sent[2].model, sent[2].prompt], ['sonnet', modes[2].prompt]);
});

test('tasks-mover: addTaskDoItems — пустая altModel без подсказки, меню без scope не падает', async () => {
  const { loaded, sent } = loadSpy();
  const menu = fakeMenu();
  loaded.addTaskDoItems({ settings: { projectCwd: '/vault', altModel: '' } }, menu, [MODE]);
  assert.deepEqual(menu.items.map(i => i.title), ['Простая задача']);
  await menu.items[0].click({ ctrlKey: true });
  assert.equal('model' in sent[0], false);

  const mac = fakeMenu();
  loadSpy({ Platform: { isMacOS: true } }).loaded
    .addTaskDoItems({ settings: { altModel: 'sonnet' } }, mac, [MODE]);
  assert.equal(mac.items[1].title, 'Cmd - sonnet');
});

// настоящий onload с заглушками Obsidian и window: команды, меню, вкладка настроек
async function loadOnload(data) {
  const commands = {};
  const menus = [];
  const tabs = [];
  const spy = loadSpy({
    Plugin: class {
      async loadData() { return data; }
      async saveData() {}
      addCommand(c) { commands[c.id] = c; }
      addSettingTab(tab) { tabs.push(tab); }
      registerInterval() {}
      registerEvent() {}
      registerEditorExtension() {}
      registerMarkdownPostProcessor() {}
    },
    PluginSettingTab: class {},
    Menu: class {
      constructor() {
        const menu = fakeMenu({ showAtPosition(p) { this.at = p; } });
        menus.push(menu);
        return menu;
      }
    },
    Setting: class {
      constructor(el) { this.el = el; }
      setName(name) { this.name = name; return this; }
      setDesc(desc) { this.desc = desc; return this; }
      addText(build) {
        const field = this.el.fields[this.name] = { desc: this.desc };
        const text = {
          setPlaceholder() { return this; },
          setValue(v) { field.value = v; return this; },
          onChange(f) { field.change = f; return this; },
        };
        build(text);
        return this;
      }
      addToggle(build) {
        const field = this.el.fields[this.name] = { desc: this.desc };
        const toggle = {
          setValue(v) { field.value = v; return this; },
          onChange(f) { field.change = f; return this; },
        };
        build(toggle);
        return this;
      }
    },
  }, { window: { setInterval() {}, innerWidth: 800, innerHeight: 600 } });
  const instance = new spy.loaded();
  instance.app = { workspace: { on() {}, onLayoutReady() {} }, vault: { on() {} } };
  await instance.onload();
  return { ...spy, instance, commands, menus, tabs };
}

const fakeEditor = (lines, line, cm) => ({
  cm,
  lineCount: () => lines.length,
  getLine: i => lines[i],
  getCursor: () => ({ line, ch: 0 }),
  posToOffset: () => 0,
});
const TASKS_FILE = { file: { name: 'tasks.md' } };

test('tasks-mover: команда do-task — где доступна, меню у курсора, открытие сессии', async () => {
  const { commands, menus, sent } = await loadOnload({ projectCwd: '/vault' });
  const cmd = commands['do-task'];
  assert.deepEqual([cmd.name, cmd.icon], ['Сделать задачу', 'play']);
  assert.deepEqual(plain(cmd.hotkeys), [{ modifiers: ['Mod', 'Shift'], key: 'C' }]);

  const run = (checking, idx, ctx = TASKS_FILE, cm) => cmd.editorCheckCallback(checking, fakeEditor(TASKS, idx, cm), ctx);
  for (const idx of [0, 2, 6, 7]) assert.equal(run(true, idx), false, String(idx));
  assert.equal(run(true, 5, { file: { name: 'projects.md' } }), false);
  assert.equal(run(true, 5, { file: null }), false);
  assert.equal(run(true, 5), true);
  assert.equal(menus.length, 0, 'проверка ничего не открывает');

  // w11m не отвечает (GET падает), а меню всё равно открывается
  assert.equal(run(false, 5), true);
  assert.equal(menus[0].items[4].title, 'Ctrl - sonnet', 'модель по умолчанию');
  assert.deepEqual(plain(menus[0].at), { x: 400, y: 300 });
  run(false, 5, TASKS_FILE, { coordsAtPos: () => ({ left: 10, bottom: 20 }) });
  assert.deepEqual(plain(menus[1].at), { x: 10, y: 20 });

  run(false, 1);
  assert.deepEqual(sent, [{ id: 'second-a', action: 'terminal' }]);
  assert.equal(menus.length, 2, 'у задачи с сессией меню нет');
});

test('tasks-mover: команда do-task без projectCwd — уведомление', async () => {
  const { commands, menus, notices } = await loadOnload({});
  commands['do-task'].editorCheckCallback(false, fakeEditor(TASKS, 5), TASKS_FILE);
  assert.deepEqual(notices, ['Сделать задачу: в настройках tasks-mover не задан Project directory for new sessions']);
  assert.equal(menus.length, 0);
});

test('tasks-mover: настройка Alternative model — пустое значение остаётся пустым', async () => {
  const { instance, tabs } = await loadOnload({});
  const containerEl = { fields: {}, empty() {} };
  tabs[0].containerEl = containerEl;
  tabs[0].display();
  const field = containerEl.fields['Alternative model'];
  assert.equal(field.value, 'sonnet');
  assert.equal(field.desc,
    'Ctrl+click (Cmd on macOS) or Ctrl+Enter on a «Сделать задачу» mode starts the session with this model. Empty: Ctrl does nothing special.');
  await field.change(' haiku ');
  assert.equal(instance.settings.altModel, 'haiku');
  await field.change('  ');
  assert.equal(instance.settings.altModel, '');
});

test('tasks-mover: настройки вида - 5 закрытых и одна задача по умолчанию, мусор не сохраняется', async () => {
  const { instance, tabs } = await loadOnload({});
  assert.deepEqual([instance.settings.visibleDone, instance.settings.singleOpen], [5, true]);
  const containerEl = { fields: {}, empty() {} };
  tabs[0].containerEl = containerEl;
  tabs[0].display();
  const count = containerEl.fields['Done tasks on screen'];
  assert.equal(count.value, '5');
  await count.change(' 0 ');
  assert.equal(instance.settings.visibleDone, 0);
  for (const junk of ['-1', '2.5', 'abc']) await count.change(junk);
  assert.equal(instance.settings.visibleDone, 0);
  await count.change('');
  assert.equal(instance.settings.visibleDone, 5);
  await containerEl.fields['One task unfolded'].change(false);
  assert.equal(instance.settings.singleOpen, false);
});

// ---- группы «## <название>» внутри раздела -----------------------------------

const GROUPED = [
  '# Week:',           // 0
  '- [x] z',           // 1
  '- [ ] a',           // 2
  '## Сад',            // 3
  '- [ ] b',           // 4
  '- [ ] c',           // 5
  '## Дом',            // 6
  '# Week+',           // 7
  '- [ ] p',           // 8
  '## Сад',            // 9
  '- [ ] q',           // 10
  '',
  '> легенда',
];

test('tasks-mover: findInsert — позиции раздела берут только задачи без группы', () => {
  const { findInsert } = plugin;
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week begin'), 2);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week end'), 3);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week+ begin'), 8);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week+ end'), 9);
  // без группы пусто — под заголовок раздела, а не в первую группу
  assert.equal(findInsert(['# Week:', '## Сад', '- [ ] b'], 'tasks.md', 'Week begin'), 1);
  assert.equal(findInsert(['# Week:', '## Сад', '- [ ] b'], 'tasks.md', 'Week end'), 1);
});

test('tasks-mover: findInsert — конец и начало группы, одноимённые группы разделов не путаются', () => {
  const { findInsert } = plugin;
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week end', 'Сад'), 6);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week begin', 'Сад'), 4);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week end', 'Дом'), 7);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week+ end', 'Сад'), 11);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week+ begin', 'Сад'), 10);
});

test('tasks-mover: findInsert — группы «begin» и «Week+», группы в Waiting', () => {
  const { findInsert } = plugin;
  const odd = ['# Week:', '## Week+', '- [ ] a', '## begin', '- [ ] b', '# Week+', '- [ ] p'];
  assert.equal(findInsert(odd, 'tasks.md', 'Week end', 'Week+'), 3);
  assert.equal(findInsert(odd, 'tasks.md', 'Week end', 'begin'), 5);
  assert.equal(findInsert(odd, 'tasks.md', 'Week begin', 'begin'), 4);
  const waiting = ['# Week:', '# Waiting', '- [ ] w', '## Ответ', '- [ ] x', '- [ ] y', '# Week+'];
  assert.equal(findInsert(waiting, 'tasks.md', 'Waiting'), 3);
  assert.equal(findInsert(waiting, 'tasks.md', 'Waiting', 'Ответ'), 6);
  assert.equal(findInsert(waiting, 'tasks.md', 'Waiting begin', 'Ответ'), 4);
});

test('tasks-mover: findInsert — группы уже нет: конец раздела без группы', () => {
  const { findInsert } = plugin;
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week begin', 'Нет'), 3);
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week+ end', 'Нет'), 9);
  // группа другого раздела — тоже нет
  assert.equal(findInsert(GROUPED, 'tasks.md', 'Week+ begin', 'Дом'), 9);
});

const HEADINGS = [[1, 'Week:'], [2, 'Сад'], [2, 'Дом'], [1, 'Waiting'], [2, 'Ответ'], [1, 'Week+'], [2, 'Сад'], [3, 'Глубже']]
  .map(([level, heading]) => ({ level, heading }));

// Меню переноса с поддельными Obsidian и редактором: пункты по заголовкам и
// перенос из tasks-future.md в tasks.md по клику.
function moveMenu(headings, target) {
  const notices = [];
  const { addMoveItems } = loadPlugin({ Notice: class { constructor(text) { notices.push(text); } } });
  const file = { data: target };
  const fake = {
    app: {
      vault: {
        getAbstractFileByPath: (path) => (path === 'tasks.md' ? file : null),
        process: async (f, fn) => { f.data = fn(f.data); },
      },
      metadataCache: { getFileCache: (f) => (f === file ? { headings } : null) },
      plugins: { getPlugin: () => null },
    },
  };
  const editor = { lineCount: () => 1, getLine: () => '- [ ] n', replaceRange: () => {} };
  const items = [];
  const menu = {
    addSeparator: () => items.push({ title: '---' }),
    addItem: (build) => {
      const item = {};
      const li = {
        setTitle(t) { item.title = t; return li; },
        onClick(fn) { item.click = fn; return li; },
      };
      build(li);
      items.push(item);
    },
  };
  addMoveItems(fake, menu, editor, { name: 'tasks-future.md' },
    { startLine: 0, endLine: 1, text: '- [ ] n\n', copy: false });
  const titles = items.map((i) => i.title).filter((t) => t === '---' || t.startsWith('tasks:'));
  return {
    titles,
    notices,
    file,
    click: (title, evt) => items.find((i) => i.title === title).click(evt),
  };
}

test('tasks-mover: меню переноса — группы после end своего раздела', () => {
  const { titles } = moveMenu(HEADINGS, '');
  assert.deepEqual(titles.slice(0, titles.indexOf('tasks: Week+ › Сад') + 1), [
    'tasks: Week begin', 'tasks: Week end', 'tasks: Week › Сад', 'tasks: Week › Дом',
    'tasks: Waiting', 'tasks: Waiting › Ответ',
    '---',
    'tasks: Week+ begin', 'tasks: Week+ end', 'tasks: Week+ › Сад',
  ]);
});

test('tasks-mover: клик по группе — в конец, с Ctrl или Cmd — в начало', async () => {
  const data = GROUPED.join('\n');
  for (const [evt, at] of [[{}, 6], [undefined, 6], [{ ctrlKey: true }, 4], [{ metaKey: true }, 4]]) {
    const menu = moveMenu(HEADINGS, data);
    await menu.click('tasks: Week › Сад', evt);
    const expected = [...GROUPED];
    expected.splice(at, 0, '- [ ] n');
    assert.equal(menu.file.data, expected.join('\n'), JSON.stringify(evt));
    assert.deepEqual(menu.notices, ['Moved to tasks.md (Week › Сад)']);
  }
  const menu = moveMenu(HEADINGS, data);
  await menu.click('tasks: Week end', { ctrlKey: true });
  assert.equal(menu.file.data.split('\n')[3], '- [ ] n');
  assert.deepEqual(menu.notices, ['Moved to tasks.md (Week end)']);
});

// ---- вид списков задач: расчёт скрытых закрытых и складок -------------------

const json = v => JSON.parse(JSON.stringify(v));
const listItems = lines => json(plugin.listItems(lines));
const hiddenRuns = (lines, limit) => json(plugin.hiddenRuns(lines, limit));

// номер строки по куску текста (он обязан быть в списке ровно один раз)
const at = (lines, text) => {
  const found = lines.flatMap((l, i) => (l.includes(text) ? [i] : []));
  assert.equal(found.length, 1, `строка «${text}»`);
  return found[0];
};
const span = (lines, head, last) => ({ from: at(lines, head), to: at(lines, last) });
const plan = (before, after, opts = {}) => {
  const r = json(plugin.foldPlan(before, after, { external: false, caret: 0, singleOpen: true, ...opts }));
  const byLine = (a, b) => a.from - b.from;
  return { fold: r.fold.sort(byLine), unfold: r.unfold.sort(byLine) };
};
const NOTHING = { fold: [], unfold: [] };

const done = (n, subs = 0) => [`- [x] закрытая ${n} ✅ 2027-01-01`, ...Array.from({ length: subs }, (_, i) => `\t- шаг ${n}.${i + 1}`)];
const doneRange = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => done(from + i)).flat();

test('вид задач: listItems - пункты с подпунктами и все задачи верхнего уровня', () => {
  const lines = [
    '# Week:',
    '- [ ] альфа ➕ 2027-01-01',
    '\t- раз',
    '\t\t- глубже',
    '',
    '\t- два',
    '',
    '- [x] бета',
    '- просто пункт',
    '\t- внутри',
    '- без детей',
  ];
  const items = listItems(lines);
  assert.deepEqual(items.map(i => [i.line, i.end, i.top, i.done]), [
    [1, 5, true, false],
    [2, 3, false, false],
    [7, 7, true, true],
    [8, 9, false, false],
  ]);
  assert.equal(new Set(items.map(i => i.key)).size, 4);
});

test('вид задач: одинаковые названия получают разные ключи, даты и чекбокс в ключ не входят', () => {
  const a = listItems(['- [ ] полить ➕ 2027-01-01', '- [ ] полить', '- [x] чай ✅ 2027-01-02']);
  const b = listItems(['- [x] полить ➕ 2027-01-01 ✅ 2027-01-02', '- [ ] полить', '- [ ] чай']);
  assert.notEqual(a[0].key, a[1].key);
  assert.deepEqual(a.map(i => i.key), b.map(i => i.key));
});

test('вид задач: строки внутри блока кода - не задачи', () => {
  const lines = [
    '- [ ] с примером',
    '\t```',
    '- [x] это код',
    '\t```',
    '```',
    '- [x] тоже код',
    '```',
    '- [x] настоящая',
  ];
  assert.deepEqual(listItems(lines).map(i => [i.line, i.end]), [[0, 3], [7, 7]]);
  const code = ['```', ...doneRange(1, 9), '```'];
  assert.deepEqual(hiddenRuns(code, 5), []);
});

test('вид задач: из семи закрытых скрыты две верхние вместе с подпунктами', () => {
  const lines = ['# Week:', '', ...done(1, 2), ...done(2, 1), ...doneRange(3, 7), '- [ ] открытая'];
  assert.deepEqual(hiddenRuns(lines, 5), [{ from: at(lines, 'закрытая 1 '), to: at(lines, 'шаг 2.1'), count: 2 }]);
  assert.deepEqual(hiddenRuns(lines, 0), []);
  assert.deepEqual(hiddenRuns(['# Week:', ...doneRange(1, 5)], 5), []);
});

test('вид задач: пустая строка цепочку не рвёт, заголовок, открытая задача и текст рвут', () => {
  const blank = [...doneRange(1, 3), '', ...doneRange(4, 7)];
  assert.deepEqual(hiddenRuns(blank, 5), [{ from: 0, to: 1, count: 2 }]);
  for (const breaker of ['## группа', '- [ ] открытая', 'абзац', '- простой пункт', '- [-] отменённая']) {
    assert.deepEqual(hiddenRuns([...doneRange(1, 4), breaker, ...doneRange(5, 8)], 5), [], breaker);
  }
  const two = [...doneRange(1, 6), '## группа', ...doneRange(11, 17)];
  assert.deepEqual(hiddenRuns(two, 5).map(r => r.count), [1, 2]);
});

test('вид задач: закрытая в конце файла без перевода строки', () => {
  const lines = [...doneRange(1, 5), ...done(6, 2)];
  assert.deepEqual(hiddenRuns(lines, 5), [{ from: 0, to: 0, count: 1 }]);
  assert.deepEqual(hiddenRuns([...doneRange(1, 5), ...done(6, 2), ''], 1), [{ from: 0, to: 4, count: 5 }]);
  assert.deepEqual(listItems(lines).at(-1), { ...listItems(lines).at(-1), line: 5, end: lines.length - 1 });
});

test('вид задач: подпись строки «ещё N закрытых»', () => {
  const cases = [[1, 'закрытую'], [2, 'закрытые'], [5, 'закрытых'], [11, 'закрытых'], [12, 'закрытых'], [21, 'закрытую'], [85, 'закрытых']];
  for (const [n, word] of cases) {
    assert.equal(plugin.hiddenLabel(n, false), `Показать ещё ${n} ${word}`);
    assert.equal(plugin.hiddenLabel(n, true), `Скрыть ${n} ${word}`);
  }
});

const DOC = [
  '# Week:',
  '- [ ] альфа',
  '\t- а1',
  '\t\t- а1.1',
  '- [ ] бета',
  '\t- б1',
  '- [ ] гамма',
  '\t- г1',
  '- [ ] дельта без подпунктов',
];
// вложенный «а1» - строка над «а1.1»
const nested = lines => ({ from: at(lines, 'а1.1') - 1, to: at(lines, 'а1.1') });
const FOLDED = [span(DOC, 'альфа', 'а1.1'), nested(DOC), span(DOC, 'бета', 'б1'), span(DOC, 'гамма', 'г1')];

test('вид задач: внешняя правка в двух местах сохраняет складки между ними, вложенную тоже', () => {
  const after = DOC.map(l => l.replace('- а1.1', '- а1.1 дописано').replace('- г1', '- г1 дописано'));
  // редактор заменил кусок от первой до последней правки - складки в нём пропали
  assert.deepEqual(plan({ lines: DOC, folds: FOLDED }, { lines: after, folds: [] }, { external: true }),
    { fold: FOLDED, unfold: [] });
  assert.deepEqual(plan({ lines: DOC, folds: FOLDED }, { lines: after, folds: FOLDED }, { external: true }), NOTHING);
});

test('вид задач: подпункт, дописанный в конец свёрнутой задачи, уходит под складку', () => {
  const after = [...DOC.slice(0, 6), '\t- б2 от агента', ...DOC.slice(6)];
  const r = plan({ lines: DOC, folds: [span(DOC, 'бета', 'б1')] }, { lines: after, folds: [span(after, 'бета', 'б1')] }, { external: true });
  assert.deepEqual(r, { fold: [span(after, 'бета', 'б2')], unfold: [span(after, 'бета', 'б1')] });
});

test('вид задач: новая задача от агента свёрнута, развёрнутая остаётся развёрнутой', () => {
  const after = [...DOC, '- [ ] эпсилон', '\t- э1', ''];
  after[at(DOC, 'дельта')] = '- [ ] дельта без подпунктов';
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'бета'));
  const r = plan({ lines: DOC, folds }, { lines: after, folds }, { external: true });
  assert.deepEqual(r, { fold: [span(after, 'эпсилон', 'э1')], unfold: [] });
});

test('вид задач: первый подпункт от агента сворачивается', () => {
  const after = [...DOC, '\t- д1'];
  const r = plan({ lines: DOC, folds: FOLDED }, { lines: after, folds: FOLDED }, { external: true });
  assert.deepEqual(r.fold, [span(after, 'дельта', 'д1')]);
});

test('вид задач: складка, смещённая заменой на развёрнутую задачу, снимается', () => {
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'бета'));
  const stray = span(DOC, 'бета', 'б1');
  const r = plan({ lines: DOC, folds }, { lines: DOC, folds: [...folds, stray] }, { external: true });
  assert.deepEqual(r, { fold: [], unfold: [stray] });
});

test('вид задач: одинаковые названия - складка не переходит на вторую', () => {
  const lines = ['- [ ] полить', '\t- кактус', '- [ ] полить', '\t- фикус'];
  const first = { from: 0, to: 1 };
  const after = ['- [ ] чай', ...lines];
  assert.deepEqual(plan({ lines, folds: [first] }, { lines: after, folds: [] }, { external: true }).fold, [{ from: 1, to: 2 }]);
  // агент поменял задачи местами: складка едет за своими подпунктами
  const swapped = [...lines.slice(2), ...lines.slice(0, 2)];
  assert.deepEqual(plan({ lines, folds: [first] }, { lines: swapped, folds: [] }, { external: true }).fold, [{ from: 2, to: 3 }]);
});

test('вид задач: одноимённая вставлена выше, а старая изменена - складки по подпунктам', () => {
  const lines = ['- [ ] полить', '\t- кактус'];
  const after = ['- [ ] полить', '\t- фикус', '- [ ] полить', '\t- кактус', '\t- алоэ'];
  // старая была развёрнута: развёрнутой остаётся она, новая свёрнута
  assert.deepEqual(plan({ lines, folds: [] }, { lines: after, folds: [] }, { external: true }),
    { fold: [{ from: 0, to: 1 }], unfold: [] });
});

test('вид задач: агент закрыл развёрнутую задачу и унёс её вверх - свёрнута, остальные как были', () => {
  const after = [DOC[0], '- [x] бета ✅ 2027-01-02', '\t- б1', ...DOC.slice(1, 4), ...DOC.slice(6)];
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'бета'));
  const r = plan({ lines: DOC, folds }, { lines: after, folds: [] }, { external: true, caret: 2 });
  assert.deepEqual(r.fold, [
    span(after, 'бета', 'б1'), span(after, 'альфа', 'а1.1'),
    nested(after), span(after, 'гамма', 'г1'),
  ]);
});

test('вид задач: агент дописал ссылку в название развёрнутой задачи - она остаётся развёрнутой', () => {
  const after = DOC.map(l => l.replace('бета', 'бета [[Заметка]]'));
  const longer = [...after.slice(0, 6), '\t- б2', ...after.slice(6)];
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'бета'));
  const r = plan({ lines: DOC, folds }, { lines: longer, folds: [] }, { external: true });
  assert.ok(!r.fold.some(f => f.from === at(longer, 'бета')));
});

test('вид задач: развернул бету при открытой альфе - сворачивается только альфа', () => {
  const before = FOLDED.filter(f => f.from !== at(DOC, 'альфа'));
  const after = before.filter(f => f.from !== at(DOC, 'бета'));
  assert.deepEqual(plan({ lines: DOC, folds: before }, { lines: DOC, folds: after }),
    { fold: [span(DOC, 'альфа', 'а1.1')], unfold: [] });
  assert.deepEqual(plan({ lines: DOC, folds: before }, { lines: DOC, folds: after }, { singleOpen: false }), NOTHING);
});

test('вид задач: «развернуть всё» оставляет развёрнутыми все', () => {
  assert.deepEqual(plan({ lines: DOC, folds: FOLDED }, { lines: DOC, folds: [] }), NOTHING);
});

test('вид задач: первый подпункт с курсором в нём сворачивает остальные', () => {
  const after = [...DOC, '\t- '];
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'альфа'));
  const r = plan({ lines: DOC, folds }, { lines: after, folds }, { caret: after.length - 1 });
  assert.deepEqual(r, { fold: [span(DOC, 'альфа', 'а1.1')], unfold: [] });
});

test('вид задач: набор в названии открытой задачи не сворачивает другие открытые', () => {
  const after = DOC.map(l => l.replace('бета', 'бетаx'));
  assert.deepEqual(plan({ lines: DOC, folds: [] }, { lines: after, folds: [] }), NOTHING);
  const replaced = DOC.map(l => l.replace('бета', 'совсем другое название'));
  assert.deepEqual(plan({ lines: DOC, folds: [] }, { lines: replaced, folds: [] }), NOTHING);
});

test('вид задач: перенесённый или вставленный блок не считается развёрнутым пользователем', () => {
  const after = [...DOC, '- [ ] эпсилон', '\t- э1'];
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'альфа'));
  assert.deepEqual(plan({ lines: DOC, folds }, { lines: after, folds }), NOTHING);
});

test('вид задач: закрытие сворачивает подпункты, если курсор не в них', () => {
  const after = DOC.map(l => l.replace('- [ ] бета', '- [x] бета ✅ 2027-01-02'));
  const folds = FOLDED.filter(f => f.from !== at(DOC, 'бета'));
  const states = [{ lines: DOC, folds }, { lines: after, folds }];
  assert.deepEqual(plan(...states, { caret: at(DOC, 'бета') }).fold, [span(DOC, 'бета', 'б1')]);
  assert.deepEqual(plan(...states, { caret: at(DOC, 'б1') }), NOTHING);
});
