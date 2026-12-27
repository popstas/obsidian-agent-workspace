// tests/skills.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, SKILLS_LIST, skillNames, frontmatter, renderSkillsList } from '../scripts/lib/repo.mjs';

const EXPECTED = [
  'askme', 'close-task', 'create-task', 'decompose', 'demo-content-delete', 'do-task',
  'learn', 'list-tasks', 'monthly-review', 'new-task', 'obsidian-vault', 'prepare-task',
  'shared-data', 'snoozed-review', 'snoozed-task', 'sync-conflicts', 'tasks-list', 'vault-connect',
  'weekly-report', 'weekly-review', 'worklog',
];

test('состав скиллов совпадает с ожидаемым', () => {
  assert.deepEqual(skillNames(), EXPECTED);
});

test('у каждого скилла валидный frontmatter', () => {
  for (const name of skillNames()) {
    const text = readFileSync(join(REPO, 'skills', name, 'SKILL.md'), 'utf8');
    const fm = frontmatter(text);
    assert.ok(fm, `${name}: нет frontmatter`);
    assert.equal(fm.name, name, `${name}: поле name не совпадает с именем каталога`);
    assert.ok(fm.description && fm.description.length > 20, `${name}: пустой или слишком короткий description`);
  }
});

// Самый большой скилл на 27.12.2026 - monthly-review, 21,8 тыс. символов.
test('SKILL.md не больше 22 000 символов', () => {
  for (const name of skillNames()) {
    const text = readFileSync(join(REPO, 'skills', name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const size = [...text].length;
    assert.ok(size <= 22000,
      `${name}: ${size} символов. Вынеси редкое в файл рядом, в SKILL.md оставь строку, когда его читать`);
  }
});

test('Skills list.md актуален', () => {
  const onDisk = readFileSync(join(REPO, SKILLS_LIST), 'utf8');
  assert.equal(onDisk, renderSkillsList(),
    'Skills list.md устарел — запусти npm run gen:skills-list');
});

// Зовётся перед каждым обращением к tasks.md и грузится почти в каждой сессии.
test('tasks-list остаётся коротким', () => {
  const text = readFileSync(join(REPO, 'skills', 'tasks-list', 'SKILL.md'), 'utf8');
  assert.ok(text.length <= 1200, `tasks-list/SKILL.md: ${text.length} знаков, предел 1200`);
});

test('new-task - тонкая ссылка на create-task', () => {
  const text = readFileSync(join(REPO, 'skills', 'new-task', 'SKILL.md'), 'utf8');
  assert.match(text, /create-task/);
  assert.ok(text.split('\n').length < 25, 'new-task должен остаться тонким');
});

test('do-task: выбор задачи, без prepare-task, разбор', () => {
  const text = readFileSync(join(REPO, 'skills', 'do-task', 'SKILL.md'), 'utf8');
  assert.match(text, /prepare-task/);
  assert.match(text, /без prepare-task/);
  assert.match(text, /Контекст собран/);
  assert.match(text, /^## do-task|`## do-task`/m);
  assert.match(text, /close-task/);
  assert.match(text, /worklog/);
});

test('vault-connect в репозитории остаётся шаблоном', () => {
  const text = readFileSync(join(REPO, 'skills', 'vault-connect', 'SKILL.md'), 'utf8');
  assert.match(text, /VAULT = `<НЕ УСТАНОВЛЕН>`/,
    'плейсхолдер пути обязан остаться: на него опирается и гард скилла, и его самоустановка');
  assert.match(text, /^## Установка/m,
    'шаблон обязан объяснять, как поставить себя в user scope агента');
});

test('shared-data держит контракт ключа и не затирает настройки', () => {
  const text = readFileSync(join(REPO, 'skills', 'shared-data', 'SKILL.md'), 'utf8');
  for (const s of ['`shared_data`', 'первый существующий путь', '`.claude/settings.local.json`',
    '`permissions.additionalDirectories`', 'Shared drives', 'Общие диски', 'GoogleDrive-', 'Состав:', '/add-dir']) {
    assert.ok(text.includes(s), `нет: ${s}`);
  }
  assert.match(text, /не перезаписывай/i);
  assert.match(text, /только для чтения/i);
  const sample = readFileSync(join(REPO, '.workspace', 'vault-config.md'), 'utf8');
  assert.ok(sample.includes('`shared_data`'), 'ключа нет в образце vault-config.md');
});
