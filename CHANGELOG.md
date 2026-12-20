# Changelog

> Дневные логи лежат вложенно — `Log/YYYY/MM/YYYY-MM-DD.md`; недельные отчёты по-прежнему лежат плоско в `Log/Reports/`.
>
> Репозиторий до-единичный: breaking changes едут минорным бампом, с пометкой BREAKING под версией, где они случились.

## 0.7.0


> **BREAKING.** скиллы task-prepare и first-task-do переименованы в prepare-task и do-task без псевдонимов, new-task стал коротким именем create-task. Обновляйте vault промптом из README: он переносит правки и разделы .workspace/skill-overrides.md под новые имена.


### Features

- Focus-existing-tab - переход на уже открытую вкладку вместо дубля
- Focus-existing-tab ищет открытую вкладку только в текущей группе
- Prepare-task, create-task, do-task - новые имена скиллов задач (#11)

## 0.6.0



### Documentation

- Skill-overrides - абзац о конфиге vault без истории переезда

### Features

- Режим «Brainstorming + Автопилот» у «Сделать задачу»
- Snoozed-review сохраняет дату создания при переносе
- Свёрнутая задача остаётся свёрнутой после переноса
- Task-prepare переименовывает сессию под задачу
- Shared-data - папка общих данных вне vault (#10)

### Refactor

- New-task и close-task короче, редкие ветки вынесены в references

## 0.5.1



### Bug Fixes

- Отказ заменить скилл не ломает вольт, обновление можно повторить (#9)

### Documentation

- Короткие description без списков фраз-триггеров

## 0.5.0


> **BREAKING.** vault-config.md переезжает в .workspace/, старый путь читается запасным


### Bug Fixes

- Искать скиллы в корневом skills/ вольта
- Автоперезапуск джобов без раннера, хук пересобирает demo-manifest
- Weekly-report сверяет хвосты с прошлым отчётом, а не по дате ✅
- Отчёт в подпапке папки отчётов тоже распознаётся

### CI

- MacOS-нога только при правках .sh, тестов и workflow

### Features

- Сворачивать подпункты задачи сразу при закрытии
- Monthly-review и snoozed-review запускаются из других скиллов, дедлайн 📅 в tasks.md
- Клик по «- Сессия <имя>» открывает сессию Claude Code
- Ctrl+Shift+X в отчёте копирует пункт в Главное
- Vault-config.md переезжает в .workspace/, старый путь читается запасным
- .workspace/skill-overrides.md - переопределения встроенных скиллов
- Weekly-report - Главное, порядок направлений по projects:, первый список проектов
- Monthly-review - Главное в месячном итоге
- Чистые функции для «Сделать задачу»
- Пункт «Сделать задачу» в меню tasks.md
- «Сделать задачу» записывает сессию в задачу через /sess2task
- Content-width — ширина контента 1000px
- Подменю режимов у «Сделать задачу»
- 0.5.0 - настройка в .workspace и обновление с 0.2+ (#8)

### Testing

- Раздел overrides в CLAUDE.md ищется и при CRLF

## 0.4.2



### Bug Fixes

- Scan.sh совместим с bash 3.2 и BSD; доп. папки через секцию sync-conflicts в vaults-config
- Учесть скилл sync-conflicts в тестах и Skills list, памятка о пересборке в CONTRIBUTING
- Горизонтальный скролл вкладок колесом в Obsidian 1.14
- Switcher файлов открывается и на русской раскладке (Ctrl+Shift+Щ)
- Предлагать monthly-review в первую неделю месяца
- Повтор запуска pwsh при крахе .NET-хоста на раннере

### Features

- Разбор конфликтных копий Syncthing с бэкапом, режим all по vaults-config
- Команда Fold all lists (Ctrl+Alt+Shift+-) - свернуть все списки с вложенностью, заголовки открыты
- Группы в разделе Сделал - заголовки #### вместо пунктов списка

## 0.4.1



### Bug Fixes

- Показывать отложенные задачи с наступившей датой

## 0.4.0



### Features

- Switcher файлов по времени изменения (Ctrl+Shift+O)
- Интервью по развилкам последнего ответа через AskUserQuestion

## 0.3.0



### Bug Fixes

- Правки по первой установке на Windows через Codex

### Documentation

- Аннотированный тег в релизе и характер генерации CHANGELOG
- Обновить хэш CONTRIBUTING.md в демо-манифесте
- Как поставить vault-connect в user scope агента
- Промпт настройки в начале README
- Task-prepare в README, CLAUDE.md и INTEGRATION.md

### Features

- Vault-connect — запись в vault из других проектов
- Фиксировать ответы на NEEDS-INPUT в задачах и заметке
- Task-prepare - однократный разбор задачи, first-task-do сведён к обёртке
- Предлагать разбор сразу после заведения задачи
- Фиксировать исполнителя правок во внешних системах

## 0.2.0


> **BREAKING.** vault-paths.md → vault-config.md, ключи dashboard/tasks_legend/work_email

> **BREAKING.** weekly-report на report_day, направления и обязательное weekly-review

> **BREAKING.** new-task — директивы, проектные задачи, вставка в начало по умолчанию

> **BREAKING.** удалить base-sync без замены


### Bug Fixes

- Obsidian-vault Sensitivity — общее правило про агентов/shell
- Guard ловит голый домашний путь; убрать конкретику машины из obsidian-vault
- Weekly-review ссылается на ключ tasks_legend, а не на литерал легенды
- Obsidian-vault ссылается на ключ tasks_legend, а не на литерал легенды
- Close-task возвращает явные откаты для отсутствующего projects.md и обратной ссылки
- Формат Unreleased-записи по шаблону cliff.toml
- Устраняет находки финального ревью миграции симлинков
- Точечное построчное исключение guard и правка онбординга report_day

### Documentation

- Прогон на чистом Obsidian

### Features

- Правила .stignore для Syncthing
- Agent Workspace — новое имя и пользовательский README
- Vault-paths.md → vault-config.md, ключи dashboard/tasks_legend/work_email
- Поднять дельту snoozed-task из vault
- Weekly-review читает dashboard и work_email из vault-config
- Monthly-review на vault-config и ключ tasks_legend
- Obsidian-vault описывает vault-config и short-answer
- Obsidian-vault — правила git в вольте и восстановление данных
- Поднять дельту learn и first-task-do, учесть симлинки
- Weekly-report на report_day, направления и обязательное weekly-review
- New-task — директивы, проектные задачи, вставка в начало по умолчанию
- Worklog — быстрые задачи, реальное время из Bash, полный путь лога
- Close-task синхронизирует projects.md, list-tasks исключает бэклог
- Удалить base-sync без замены

## 0.1.0


> **BREAKING.** плоский формат Log/YYYY-MM-DD.md больше не
поддерживается; инструкция `cp -r skills/*` заменена на marketplace.

> **BREAKING.** клиенту больше не нужен Node — удалён install-obsidian-plugins.mjs

> **BREAKING.** убрать промежуточный чекбокс и выровнять порог возраста


### Bug Fixes

- Проверять baseOnly по индексу git и убрать из него docs/superpowers
- Закрывать онбординг-задачи, а не чистить ссылки
- Прятать scripts и tests регуляркой, задать ширину сайдбара в CSS
- Чистый stderr в PowerShell-установщике, тест на смешанный исход
- BOM для .ps1 на Windows PowerShell 5.1, тесты через все найденные интерпретаторы
- UTF-8 OutputEncoding в .ps1 — иначе CP866 на Windows 5.1
- Портируемость установщика на macOS и паритет с PowerShell
- Один снимок времени в codex-хуке и верная причина Node у Claude
- Убрать Node и jq с пути обычного пользователя
- Reject unknown args in PowerShell installer before install
- Safe nounset guard on main "$@" for bash 3.2
- Warn when installed version still misses minVersion
- Отказ вместо тихого нуля плагинов и кириллица прочь с разбираемой строки
- POSIX-пути в lock и предупреждение о неотслеженных скиллах
- Один источник путей чистки и полный baseOnly
- Убрать scripts/lib/repo.mjs из baseOnly
- Резолвить wikilinks index.md по индексу git, не по рабочему дереву
- Открытость чекбокса не завязана на конкретный символ
- Не разводить remote в режиме «только скиллы», знание о bootstrap — в README
- Предупреждение bootstrap не звучит как ошибка
- Дочистить символо-специфичные якоря открытой задачи
- Ссылаться на скиллы код-спаном, а не вайклинком

### CI

- Гонять bash-установщик на macOS против системного /bin/bash 3.2

### Documentation

- Add INTEGRATION.md guiding per-user skill adaptation
- Add English integration prompt; rename add-task skill to new-task
- Replace vendor-specific tracker example with generic CRM
- Add # Week / # Week+ task sections to skills
- Preserve author and quote on tasks
- Deidentify from Claude Code to any agent
- Log night work to previous day, no duplicate header
- Translate README to English, add README_ru.md
- Убрать пустые каталоги после чистки демо и уточнить CLI-форму marketplace
- Как связать skills с .agents/skills для Codex
- Вопросы с примерами, меньше вопросов
- Вопрос про день сбора недельного отчёта
- Шаг 0 — установка Obsidian и подключение vault
- Нумерация вопросов и интерактивный опрос
- Исправить неточность про Node в шапке CLAUDE.md и README
- Шаг включения хуков Codex и граница по Node
- Агент сам правит config.toml, а не поручает пользователю
- Точная граница по Node на клиенте и инварианты под новую архитектуру
- Честная формулировка проверки хука Codex вместо непроверенного факта
- Грабли адаптации, на которые встал реальный прогон
- Синхронизировать таблицу адаптации со скиллами
- Полная справка по хоткеям и тест на её актуальность

### Features

- Initial public release of obsidian-agent-base
- Add base-sync and task workflow skills
- Плагин и Obsidian-вольт в одном репозитории
- Подрезать набор плагинов и добавить шаблоны недели и года
- Вендорить настройки file-explorer-plus и iconize
- Онбординг вместо демо-блоков, термин vault, группа setupDocs
- Убрать из дерева файлов CHANGELOG, CONTRIBUTING и INTEGRATION
- Wikilink на INTEGRATION и готовый промпт запуска адаптации
- Поднять адаптацию vault первой задачей лестницы
- Назвать вторую задачу по тому, что человек ищет в README
- Справка по хоткеям как заметка и задача её прочитать
- Демо-заметки в месячную папку, рядом со справкой по хоткеям
- Убрать демо-заметку про созвон
- Порог старых задач 14 дней, index.md по умолчанию
- Bash-установщик плагинов — разбор манифеста и --dry-run
- Bash-установщик плагинов — сравнение версий и установка
- PowerShell-установщик плагинов для чистой Windows
- Клиенту больше не нужен Node — удалён install-obsidian-plugins.mjs
- SessionStart-хук без Node — bash и PowerShell
- Убрать промежуточный чекбокс и выровнять порог возраста
- Рубрики отчёта из фактов, полная граница RISKY
- Корневой index.md как точка входа
- Плагин obsidian-editor-shortcuts и его хоткеи

### Testing

- Разделить паритет объекта и проверку UTF-8 в выводе .ps1
- Дискриминирующие тесты на разбор манифеста, stderr и сохранность каталога
- Дословный паритет текстов, восстановленный разбор фикстуры и якорь на позицию main

### Task

- Mark GitHub publish task as done

