'use strict';

const {
  Plugin, Notice, Menu, MarkdownView, moment,
  SuggestModal, Keymap, prepareFuzzySearch, renderResults,
  PluginSettingTab, Setting, requestUrl, editorLivePreviewField, editorInfoField, Platform,
} = require('obsidian');

// CodeMirror's fold effect — Obsidian provides @codemirror/* to plugins as
// externals. Guarded so a missing module degrades gracefully instead of
// breaking the whole plugin load.
let foldEffect = null;
let unfoldEffect = null;
let foldedRanges = null;
try { ({ foldEffect, unfoldEffect, foldedRanges } = require('@codemirror/language')); } catch (e) { /* noop */ }
let cmView = null;
try { cmView = require('@codemirror/view'); } catch (e) { /* noop */ }
let cmState = null;
try { cmState = require('@codemirror/state'); } catch (e) { /* noop */ }

const DEFAULT_SETTINGS = {
  sessionOpenUrl: 'http://127.0.0.1:9722/claude-wt/session-open',
  reportsFolder: 'Log/Reports',
  // vault directory on the machine where sessions run; '' = no new sessions
  projectCwd: '',
  // model for a Ctrl/Cmd «Сделать задачу» start; '' = Ctrl does nothing special
  altModel: 'sonnet',
  // done tasks left on screen at the bottom of every chain; 0 = hide none
  visibleDone: 5,
  // unfolding a task folds the other ones
  singleOpen: true,
};

const FILES = ['tasks.md', 'projects.md', 'tasks-future.md', 'tasks-snoozed.md', 'tasks-recurring.md', 'ideas.md'];
const TASK_RE = /^- \[.\] /;      // top-level task line (indent 0)
const ANY_TASK_RE = /^[ \t]*- \[.\] /; // task line at any indent
const DONE_RE = /^- \[x\] /i;     // top-level completed task line
const CHILD_RE = /^\s+\S/;        // indented child line
// any list line at any indent: `- `, `* `, `+ `, `1. `, `1) `, with an
// optional `[ ]` checkbox. Group 1 = indent, whole match = marker prefix.
const LIST_RE = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/;
const PROJECT_DATE_RE = /[ \t]*(?:➕|📅|✅|❌)️?[ \t]*\d{4}-\d{2}-\d{2}/gu;
const DIRECT_PROJECT_LINK_RE = /^(?:\t| {1,4})- Проект: \[\[projects\]\]/;

// ---- block extraction -----------------------------------------------------

function editorLines(editor) {
  const lines = [];
  for (let i = 0; i < editor.lineCount(); i++) lines.push(editor.getLine(i));
  return lines;
}

// Project name stripped of checkbox and Tasks date markers.
function projectTitle(line) {
  return String(line || '')
    .replace(TASK_RE, '')
    .replace(PROJECT_DATE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Remove the subtask's base indentation from a line (handles tabs, spaces, and
// mixed leading whitespace by visual column width).
function dedentLine(line, prefix, baseWidth) {
  if (!prefix) return line;
  if (line.startsWith(prefix)) return line.slice(prefix.length);
  let w = 0, i = 0;
  while (i < line.length && w < baseWidth) {
    if (line[i] === '\t') w += 4 - (w % 4);
    else if (line[i] === ' ') w++;
    else break;
    i++;
  }
  return (w > baseWidth ? ' '.repeat(w - baseWidth) : '') + line.slice(i);
}

// From the cursor line, walk up over indented children to the owning
// top-level task, then down over its children. Returns null if the owning
// line is not a task.
function getBlock(editor, cursorLine) {
  let start = cursorLine;
  while (start > 0 && CHILD_RE.test(editor.getLine(start))) start--;
  if (!TASK_RE.test(editor.getLine(start))) return null;

  const total = editor.lineCount();
  let end = start + 1;
  while (end < total && CHILD_RE.test(editor.getLine(end))) end++;

  let text = '';
  for (let i = start; i < end; i++) text += editor.getLine(i) + '\n';
  return { startLine: start, endLine: end, text };
}

// Block to move or mirror from `cursorLine` of `fileName`.
// In `projects.md`, when the cursor is on a subtask (or inside its plain
// children), mirrors that subtask instead of moving the whole project:
// dedents it to level 0, prepends `\t- Проект: [[projects]] (<project>)`, and
// sets `copy: true` so `projects.md` stays intact.
function getMoveBlock(lines, cursorLine, fileName) {
  if (!Array.isArray(lines) || cursorLine < 0 || cursorLine >= lines.length) return null;

  let topStart = cursorLine;
  while (topStart > 0 && CHILD_RE.test(lines[topStart])) topStart--;
  if (!TASK_RE.test(lines[topStart])) return null;

  if (fileName !== 'projects.md') {
    const end = blockEndIdx(lines, topStart);
    return {
      startLine: topStart,
      endLine: end,
      text: lines.slice(topStart, end).join('\n') + '\n',
      copy: false,
      backlinkInserted: false,
    };
  }

  // Walk up the indent ancestor chain to find the nearest enclosing checkbox.
  let start = topStart;
  if (ANY_TASK_RE.test(lines[cursorLine])) {
    start = cursorLine;
  } else {
    let curIndent = indentWidth(lines[cursorLine]);
    for (let i = cursorLine - 1; i >= topStart; i--) {
      const w = indentWidth(lines[i]);
      if (w < curIndent) {
        curIndent = w;
        if (ANY_TASK_RE.test(lines[i])) {
          start = i;
          break;
        }
      }
    }
  }

  if (start === topStart) {
    const end = blockEndIdx(lines, topStart);
    return {
      startLine: topStart,
      endLine: end,
      text: lines.slice(topStart, end).join('\n') + '\n',
      copy: false,
      backlinkInserted: false,
    };
  }

  const baseWidth = indentWidth(lines[start]);
  const prefix = lines[start].match(/^[ \t]*/)[0];
  let end = start + 1;
  while (end < lines.length && CHILD_RE.test(lines[end]) && indentWidth(lines[end]) > baseWidth) {
    end++;
  }

  const outLines = lines.slice(start, end).map(l => dedentLine(l, prefix, baseWidth));
  let backlinkInserted = false;
  if (!outLines.slice(1).some(l => DIRECT_PROJECT_LINK_RE.test(l))) {
    const title = projectTitle(lines[topStart]);
    const backlink = title ? `\t- Проект: [[projects]] (${title})` : '\t- Проект: [[projects]]';
    outLines.splice(1, 0, backlink);
    backlinkInserted = true;
  }

  return {
    startLine: start,
    endLine: end,
    text: outLines.join('\n') + '\n',
    copy: true,
    backlinkInserted,
  };
}

// ---- insert-position resolution -------------------------------------------

function firstTaskIdx(lines, from, to) {
  for (let i = from; i < to; i++) if (TASK_RE.test(lines[i])) return i;
  return to;
}

// index right after the block owned by the task at line i
function blockEndIdx(lines, i) {
  let j = i + 1;
  while (j < lines.length && CHILD_RE.test(lines[j])) j++;
  return j;
}

// index after the last top-level task's block in [from, to); -1 if no tasks
function lastTaskEndIdx(lines, from, to) {
  let last = -1;
  for (let i = from; i < to; i++) if (TASK_RE.test(lines[i])) last = i;
  if (last === -1) return -1;
  return blockEndIdx(lines, last);
}

// index after the last top-level completed task's block in [from, to); -1 if none
function lastDoneTaskEndIdx(lines, from, to) {
  let last = -1;
  for (let i = from; i < to; i++) if (DONE_RE.test(lines[i])) last = i;
  if (last === -1) return -1;
  return blockEndIdx(lines, last);
}

// line right after a header, skipping one blank line
function headerFallback(lines, hdr) {
  let i = hdr + 1;
  if (i < lines.length && lines[i].trim() === '') i++;
  return i;
}

// `## <group>` inside the section headed at `hdr`; -1 if it is not there
function groupIdx(lines, hdr, group) {
  for (let i = hdr + 1; i < lines.length && !/^# /.test(lines[i]); i++) {
    if (lines[i].startsWith('## ') && lines[i].slice(3).trim() === group) return i;
  }
  return -1;
}

// Returns a line index at which to splice the block into `lines`.
// In tasks.md a section position covers only the tasks above its first `## `;
// with `group` it covers that group. The group name is never part of the key.
function findInsert(lines, targetName, positionKey, group) {
  if (targetName === 'tasks.md') {
    const weekHdr = lines.findIndex(l => l === '# Week:');
    const weekPlusHdr = lines.findIndex(l => l === '# Week+');
    const isPlus = positionKey.startsWith('Week+');
    let isBegin = positionKey.endsWith('begin');

    let hdr = isPlus ? weekPlusHdr : positionKey.startsWith('Waiting') ? lines.indexOf('# Waiting') : weekHdr;
    if (group !== undefined && hdr !== -1) {
      const found = groupIdx(lines, hdr, group);
      // the group is gone (stale metadata cache): end of the ungrouped tasks
      if (found === -1) isBegin = false;
      else hdr = found;
    }
    const scopeFrom = hdr;
    // the scope ends at the next header; in Week+ also at a trailing blockquote
    const stop = isPlus ? /^\s*>|^#/ : /^##? /;
    let scopeTo = lines.findIndex((l, i) => i > hdr && stop.test(l));
    if (scopeTo === -1) scopeTo = lines.length;

    // header missing → fall back to whole-file behaviour
    if (hdr === -1) {
      return isBegin
        ? firstTaskIdx(lines, 0, lines.length)
        : Math.max(lastTaskEndIdx(lines, 0, lines.length), 0) || lines.length;
    }

    if (isBegin) {
      // "begin" = top of the OPEN tasks: skip past completed tasks that float
      // to the top of the block, landing right after the last `- [x]`.
      const doneEnd = lastDoneTaskEndIdx(lines, scopeFrom + 1, scopeTo);
      if (doneEnd !== -1) return doneEnd;
      const idx = firstTaskIdx(lines, scopeFrom + 1, scopeTo);
      return idx === scopeTo ? headerFallback(lines, hdr) : idx;
    }
    const idx = lastTaskEndIdx(lines, scopeFrom + 1, scopeTo);
    return idx === -1 ? headerFallback(lines, hdr) : idx;
  }

  // generic files: scope is the whole file
  if (positionKey === 'begin') return firstTaskIdx(lines, 0, lines.length);
  const idx = lastTaskEndIdx(lines, 0, lines.length);
  return idx === -1 ? lines.length : idx;
}

// ---- iconize integration --------------------------------------------------

// Icon assigned to a vault file (emoji or an Iconize icon name), or null.
// Iconize keeps per-path icons in `plugin.data[path]`; frontmatter `icon` is a fallback.
function fileIcon(app, path) {
  const iconize = app.plugins.getPlugin('obsidian-icon-folder');
  const entry = iconize && iconize.data ? iconize.data[path] : null;
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && entry.iconName) return entry.iconName;

  const tf = app.vault.getAbstractFileByPath(path);
  const cache = tf && app.metadataCache.getFileCache(tf);
  return (cache && cache.frontmatter && cache.frontmatter.icon) || null;
}

// Set a menu item's title, prefixing it with the file's Iconize icon.
// Emoji are inlined as text; named Iconize icons are rendered as inline SVG.
function setItemTitle(app, item, iconName, label) {
  if (!iconName) { item.setTitle(label); return; }

  // emoji → prepend directly (Iconize stores emoji verbatim)
  if (/\p{Extended_Pictographic}/u.test(iconName)) {
    item.setTitle(`${iconName} ${label}`);
    return;
  }

  // named Iconize icon → pull its SVG via the plugin API
  const iconize = app.plugins.getPlugin('obsidian-icon-folder');
  const svg = iconize && iconize.api && iconize.api.getIconByName
    ? (iconize.api.getIconByName(iconName) || {}).svgElement
    : null;
  if (!svg) { item.setTitle(label); return; }

  const frag = document.createDocumentFragment();
  const wrap = document.createElement('span');
  wrap.style.display = 'inline-flex';
  wrap.style.alignItems = 'center';
  wrap.style.gap = '6px';
  const iconSpan = document.createElement('span');
  iconSpan.innerHTML = svg;
  const s = iconSpan.querySelector('svg');
  if (s) { s.setAttribute('width', '16'); s.setAttribute('height', '16'); }
  wrap.appendChild(iconSpan);
  wrap.appendChild(document.createTextNode(label));
  frag.appendChild(wrap);
  item.setTitle(frag);
}

// Level-2 headings of each level-1 section: { 'Week:': ['…'], … }
function sectionGroups(headings) {
  const groups = {};
  let section = null;
  for (const h of headings) {
    if (h.level === 1) section = h.heading;
    else if (h.level === 2 && section) (groups[section] = groups[section] || []).push(h.heading);
  }
  return groups;
}

// Move positions inside tasks.md; Waiting only if the file has that header.
// A section position is its key, a group is { section, group } and follows the
// `end` of its section.
function tasksPositions(headings, groups = {}) {
  const of = (section, heading) => (groups[heading] || []).map(group => ({ section, group }));
  const waiting = headings.includes('Waiting') ? ['Waiting', ...of('Waiting', 'Waiting')] : [];
  return ['Week begin', 'Week end', ...of('Week', 'Week:'), ...waiting,
    'Week+ begin', 'Week+ end', ...of('Week+', 'Week+')];
}

// Populate a Menu with the flat "<file>: <position>" move leaves.
function addMoveItems(plugin, menu, editor, file, block) {
  let first = true;
  for (const target of FILES) {
    if (block.copy && target === file.name) continue;
    const label = target.replace(/\.md$/, '');
    const icon = fileIcon(plugin.app, target);
    let positions = ['begin', 'end'];
    if (target === 'tasks.md') {
      const tf = plugin.app.vault.getAbstractFileByPath(target);
      const cache = tf && plugin.app.metadataCache.getFileCache(tf);
      const headings = (cache && cache.headings) || [];
      positions = tasksPositions(headings.filter(h => h.level === 1).map(h => h.heading), sectionGroups(headings));
    }
    if (!first) menu.addSeparator();
    first = false;
    let prevKey = null;
    for (const position of positions) {
      const { section, group } = typeof position === 'string' ? {} : position;
      const key = group === undefined ? position : section;
      // divide the Week group from the Week+ group inside tasks.md
      if (prevKey && !prevKey.startsWith('Week+') && key.startsWith('Week+')) {
        menu.addSeparator();
      }
      prevKey = key;
      menu.addItem(li => {
        setItemTitle(plugin.app, li, icon, `${label}: ${group === undefined ? key : `${section} › ${group}`}`);
        li.onClick(evt => {
          if (group === undefined) return moveBlock(plugin, editor, file, block, target, key);
          // a click appends to the group, Ctrl or Cmd puts the task first
          const begin = evt && (evt.ctrlKey || evt.metaKey);
          const positionKey = begin ? `${section} begin` : section === 'Waiting' ? section : `${section} end`;
          return moveBlock(plugin, editor, file, block, target, positionKey, group);
        });
      });
    }
  }
}

// ---- keep folds across a move ----------------------------------------------

// Folds are passed around as Obsidian stores them: 0-based { from, to } lines,
// the fold running from the end of line `from` to the end of line `to`.

// Folds inside the block (the task itself and its nested items), as lines
// relative to the block start. A fold reaching past the block is cut to it.
function foldsInBlock(folds, startLine, endLine) {
  return folds
    .filter(f => f.from >= startLine && f.from < endLine)
    .map(f => ({ from: f.from - startLine, to: Math.min(f.to, endLine - 1) - startLine }))
    .filter(f => f.to > f.from);
}

// Adjust block-relative folds when one extra line is spliced in at index `at`.
function shiftFoldsForInsertedLine(folds, at) {
  return folds.map(f => ({
    from: f.from >= at ? f.from + 1 : f.from,
    to: f.to >= at ? f.to + 1 : f.to,
  }));
}

// Stored fold info of a file after `count` lines were inserted at line `idx`:
// old folds shifted, the block's own added. `info` is what foldManager.load
// returned; a record for another line count is stale — Obsidian ignores it, so
// its folds are dropped here too.
function foldInfoAfterInsert(info, oldLines, idx, count, blockFolds) {
  const old = info && info.lines === oldLines ? info.folds : [];
  return {
    folds: old
      .map(f => ({
        from: f.from >= idx ? f.from + count : f.from,
        to: f.to >= idx ? f.to + count : f.to,
      }))
      .concat(blockFolds.map(f => ({ from: f.from + idx, to: f.to + idx })))
      .sort((a, b) => a.from - b.from),
    lines: oldLines + count,
  };
}

function editorFolds(editor) {
  if (!editor.cm || !foldedRanges) return [];
  const folds = [];
  for (const it = foldedRanges(editor.cm.state).iter(); it.value; it.next()) {
    folds.push({ from: editor.offsetToPos(it.from).line, to: editor.offsetToPos(it.to).line });
  }
  return folds;
}

// Fold the block's folds again, the block now starting at line `at`.
function restoreFolds(editor, folds, at) {
  if (!editor.cm || !foldEffect) return;
  const eol = line => editor.posToOffset({ line, ch: editor.getLine(line).length });
  dispatchFolds(editor, folds.map(f => ({ from: eol(at + f.from), to: eol(at + f.to) })));
}

// The target file may be open in other panes. Obsidian reloads them from disk
// on its own time, so wait for the new text before folding (up to 3 s).
function restoreFoldsInOpenViews(app, file, folds, at, blockLines) {
  if (!folds.length) return;
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    const { view } = leaf;
    const editor = view.file === file && view.editor;
    if (!editor || !editor.cm) continue;
    let tries = 30;
    const attempt = () => {
      if (view.file !== file) return; // the pane has moved on to another note
      if (blockLines.every((l, i) => at + i < editor.lineCount() && editor.getLine(at + i) === l)) {
        restoreFolds(editor, folds, at);
      } else if (--tries > 0) window.setTimeout(attempt, 100);
    };
    attempt();
  }
}

// ---- the move --------------------------------------------------------------

async function moveBlock(plugin, editor, srcFile, block, targetPath, positionKey, group) {
  let folds = foldsInBlock(editorFolds(editor), block.startLine, block.endLine);
  if (block.backlinkInserted) folds = shiftFoldsForInsertedLine(folds, 1);

  if (!block.copy) {
    // remove the block from the source editor (keeps undo + scroll)
    const total = editor.lineCount();
    let from = { line: block.startLine, ch: 0 };
    let to;
    if (block.endLine < total) {
      to = { line: block.endLine, ch: 0 };
    } else {
      // block reaches EOF: consume the preceding newline instead
      to = { line: block.endLine - 1, ch: editor.getLine(block.endLine - 1).length };
      if (block.startLine > 0) {
        from = { line: block.startLine - 1, ch: editor.getLine(block.startLine - 1).length };
      }
    }
    editor.replaceRange('', from, to);
  }

  if (targetPath === srcFile.name) {
    const lines = editor.getValue().split('\n');
    const idx = findInsert(lines, targetPath, positionKey, group);
    const lastLine = editor.lastLine();
    if (idx > lastLine) {
      const end = { line: lastLine, ch: editor.getLine(lastLine).length };
      editor.replaceRange('\n' + block.text.replace(/\n$/, ''), end);
      restoreFolds(editor, folds, lastLine + 1);
    } else {
      editor.replaceRange(block.text, { line: idx, ch: 0 });
      restoreFolds(editor, folds, idx);
    }
  } else {
    const tf = plugin.app.vault.getAbstractFileByPath(targetPath);
    if (!tf) { new Notice(`${block.copy ? 'Copy' : 'Move'} failed: ${targetPath} not found`); return; }
    const blockLines = block.text.replace(/\n$/, '').split('\n');
    const foldManager = plugin.app.foldManager; // not in the public API
    let idx;
    await plugin.app.vault.process(tf, data => {
      const lines = data.split('\n');
      idx = findInsert(lines, targetPath, positionKey, group);
      // for a closed file: Obsidian applies the stored folds when it opens it
      if (foldManager) {
        foldManager.save(tf, foldInfoAfterInsert(foldManager.load(tf), lines.length, idx, blockLines.length, folds));
      }
      lines.splice(idx, 0, ...blockLines);
      return lines.join('\n');
    });
    restoreFoldsInOpenViews(plugin.app, tf, folds, idx, blockLines);
  }

  const where = group === undefined ? positionKey : `${positionKey.replace(/ (begin|end)$/, '')} › ${group}`;
  new Notice(`${block.copy ? 'Copied' : 'Moved'} to ${targetPath} (${where})`);
}

// ---- fold completed tasks --------------------------------------------------

// Every top-level completed (`- [x]`) task with children inside the `# Week:`
// section: [{ text, from, to }], where from..to is the foldable range (end of
// the task line → end of its last child), as Obsidian folds a list item by hand.
function doneBlocksInWeek(editor) {
  const total = editor.lineCount();
  let weekHdr = -1, weekPlusHdr = -1;
  for (let i = 0; i < total; i++) {
    const l = editor.getLine(i);
    if (weekHdr === -1 && l === '# Week:') weekHdr = i;
    else if (l === '# Week+') { weekPlusHdr = i; break; }
  }
  if (weekHdr === -1) return [];
  const scopeTo = weekPlusHdr === -1 ? total : weekPlusHdr;

  const blocks = [];
  for (let i = weekHdr + 1; i < scopeTo; i++) {
    const text = editor.getLine(i);
    if (!DONE_RE.test(text)) continue;
    // walk down over the task's indented children
    let end = i + 1;
    while (end < scopeTo && CHILD_RE.test(editor.getLine(end))) end++;
    if (end === i + 1) continue; // childless — nothing to fold
    const lastChild = end - 1;
    blocks.push({
      text,
      from: editor.posToOffset({ line: i, ch: text.length }),
      to: editor.posToOffset({ line: lastChild, ch: editor.getLine(lastChild).length }),
    });
    i = end - 1; // skip past the children we just consumed
  }
  return blocks;
}

function dispatchFolds(editor, blocks) {
  if (blocks.length) editor.cm.dispatch({ effects: blocks.map(b => foldEffect.of({ from: b.from, to: b.to })) });
  return blocks.length;
}

// Fold the children of every completed task in `# Week:`.
// Returns the number of tasks folded (-1 if the fold API is unavailable).
function foldDoneInWeek(editor) {
  if (!editor.cm || !foldEffect) return foldEffect ? 0 : -1;
  return dispatchFolds(editor, doneBlocksInWeek(editor));
}

// ---- fold all lists ---------------------------------------------------------

// Visual indent width of a line's leading whitespace (tab = 4 columns).
function indentWidth(line) {
  let w = 0;
  for (const ch of line) {
    if (ch === '\t') w += 4 - (w % 4);
    else if (ch === ' ') w++;
    else break;
  }
  return w;
}

// Like the core «Fold all headings and lists», but lists only: fold every list
// item (any level) that has more-indented child lines; headings stay open.
// Lines inside fenced code blocks are skipped.
// Returns the number of items folded (-1 if the fold API is unavailable).
function foldAllLists(editor) {
  const cm = editor.cm;
  if (!cm || !foldEffect) return foldEffect ? 0 : -1;

  const total = editor.lineCount();
  const effects = [];
  let inFence = false;
  for (let i = 0; i < total; i++) {
    const line = editor.getLine(i);
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence || !LIST_RE.test(line)) continue;

    const indent = indentWidth(line);
    let end = i + 1;
    while (end < total) {
      const l = editor.getLine(end);
      if (!l.trim() || indentWidth(l) <= indent) break;
      end++;
    }
    if (end === i + 1) continue; // childless — nothing to fold
    const lastChild = end - 1;
    const from = editor.posToOffset({ line: i, ch: line.length });
    const to = editor.posToOffset({ line: lastChild, ch: editor.getLine(lastChild).length });
    effects.push(foldEffect.of({ from, to }));
  }
  if (effects.length) cm.dispatch({ effects });
  return effects.length;
}

// ---- task views: which done tasks to hide, what to fold ----------------------

// Fence-aware view of the lines: code[i] - the line is not markdown (fenced
// block, frontmatter); indent[i] - the indent it counts with (a fenced block
// counts with the indent of its opening line).
function scanLines(lines) {
  const code = new Array(lines.length).fill(false);
  const indent = new Array(lines.length).fill(0);
  const skip = frontmatterEnd(lines);
  let fence = null, fenceIndent = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i < skip) { code[i] = true; continue; }
    if (fence) {
      code[i] = true;
      indent[i] = fenceIndent;
      const close = lines[i].match(/^\s*(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    indent[i] = indentWidth(lines[i]);
    const open = lines[i].match(/^\s*(`{3,}(?=[^`]*$)|~{3,})/);
    if (open) { fence = open[1]; fenceIndent = indent[i]; code[i] = true; }
  }
  return { code, indent };
}

// List items with children, plus every top-level task, in document order.
// `end` is the last descendant line (`line` itself without children), `key` the
// path of titles from the top level, numbered among equal ones.
function listItems(lines) {
  const { code, indent } = scanLines(lines);
  const items = [];
  const ancestors = [];
  const seen = new Map();
  for (let i = 0; i < lines.length; i++) {
    if (code[i] || !LIST_RE.test(lines[i])) continue;
    let end = i;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue;
      if (indent[j] <= indent[i]) break;
      end = j;
    }
    const top = indent[i] === 0 && TASK_RE.test(lines[i]);
    if (end === i && !top) continue;
    while (ancestors.length && ancestors[ancestors.length - 1].end < i) ancestors.pop();
    const parent = ancestors.length ? ancestors[ancestors.length - 1].key : '';
    const name = projectTitle(lines[i].replace(LIST_RE, ''));
    const path = `${parent}\n${name}`;
    const nth = (seen.get(path) || 0) + 1;
    seen.set(path, nth);
    const item = {
      key: nth > 1 ? `${path}\t#${nth}` : path,
      name, parent, depth: ancestors.length, line: i, end, top,
      done: /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[x\]/i.test(lines[i]),
    };
    items.push(item);
    ancestors.push(item);
  }
  return items;
}

// Done top-level tasks to hide: in every chain of them (blank lines do not break
// it, anything else does) all but the `limit` lowest. [{ from, to, count }].
function hiddenRuns(lines, limit) {
  if (!(limit > 0)) return [];
  const runs = [];
  let chain = [];
  const flush = () => {
    const count = chain.length - limit;
    if (count > 0) runs.push({ from: chain[0].line, to: chain[count - 1].end, count });
    chain = [];
  };
  for (const item of listItems(lines)) {
    if (!item.top) continue;
    const prev = chain[chain.length - 1];
    if (prev && lines.slice(prev.end + 1, item.line).some(l => l.trim())) flush();
    if (item.done) chain.push(item);
    else flush();
  }
  flush();
  return runs;
}

function hiddenLabel(count, expanded) {
  const unit = count % 10, tens = count % 100;
  const word = unit === 1 && tens !== 11 ? 'закрытую'
    : unit >= 2 && unit <= 4 && (tens < 12 || tens > 14) ? 'закрытые' : 'закрытых';
  return `${expanded ? 'Скрыть' : 'Показать ещё'} ${count} ${word}`;
}

// Which item of `after` was which item of `before`, as a Map. Under the same
// parent: an identical block, then the same title with a subitem in common, then
// the same title, then a title that grew or shrank, then the same place among
// the lines the change left alone.
function pairItems(beforeLines, before, afterLines, after) {
  const max = Math.min(beforeLines.length, afterLines.length);
  let head = 0, tail = 0;
  while (head < max && beforeLines[head] === afterLines[head]) head++;
  while (tail < max - head
    && beforeLines[beforeLines.length - 1 - tail] === afterLines[afterLines.length - 1 - tail]) tail++;
  const oldLine = line => {
    if (line < head) return line;
    if (line >= afterLines.length - tail) return line - afterLines.length + beforeLines.length;
    return beforeLines.length === afterLines.length ? line : -1;
  };

  const block = (lines, item) => lines.slice(item.line, item.end + 1).join('\n');
  const subitems = (lines, item) => lines.slice(item.line + 1, item.end + 1).filter(l => l.trim());
  const grew = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
  const passes = [
    (a, b) => a.name === b.name && block(afterLines, a) === block(beforeLines, b),
    (a, b) => a.name === b.name
      && subitems(afterLines, a).some(l => subitems(beforeLines, b).includes(l)),
    (a, b) => a.name === b.name,
    (a, b) => grew(a.name, b.name),
    (a, b) => oldLine(a.line) === b.line,
  ];

  const pairs = new Map();
  const taken = new Set();
  const newKey = new Map(); // key in `before` -> key in `after`
  const depth = Math.max(0, ...after.map(i => i.depth));
  for (let d = 0; d <= depth; d++) {
    const now = after.filter(i => i.depth === d);
    const old = before.filter(i => i.depth === d);
    for (const same of passes) {
      for (const a of now) {
        if (pairs.has(a)) continue;
        const b = old.find(o => !taken.has(o) && (d === 0 || newKey.get(o.parent) === a.parent) && same(a, o));
        if (!b) continue;
        pairs.set(a, b);
        taken.add(b);
        newKey.set(b.key, a.key);
      }
    }
  }
  return pairs;
}

// What to fold and unfold after the editor went from `before` to `after`
// ({ lines, folds: [{ from, to }] }). `external` - the file was rewritten from
// outside, `caret` - the caret line in `after`.
function foldPlan(before, after, { external, caret, singleOpen }) {
  const old = listItems(before.lines);
  const now = listItems(after.lines);
  const pairs = pairItems(before.lines, old, after.lines, now);
  const wasFolded = new Set(before.folds.map(f => f.from));
  const current = new Map(after.folds.map(f => [f.from, f.to]));
  const planned = new Map(current);

  for (const item of now) {
    const prev = pairs.get(item);
    const parent = item.end > item.line;
    if (external && prev) {
      if (!wasFolded.has(prev.line)) planned.delete(item.line);
      else if (parent) planned.set(item.line, item.end);
    }
    if (!item.top || !parent) continue;
    if (external && (!prev || prev.end === prev.line)) planned.set(item.line, item.end);
    const closed = item.done && prev && !prev.done;
    if (closed && (external || !(caret > item.line && caret <= item.end))) planned.set(item.line, item.end);
  }

  // one open task: exactly one of the tasks already there got opened
  if (singleOpen && !external) {
    const open = now.filter(i => i.top && i.end > i.line && !planned.has(i.line));
    const opened = open.filter(i => {
      const prev = pairs.get(i);
      return prev && !(prev.end > prev.line && !wasFolded.has(prev.line));
    });
    if (opened.length === 1) {
      for (const item of open) if (item !== opened[0]) planned.set(item.line, item.end);
    }
  }

  const result = { fold: [], unfold: [] };
  for (const [from, to] of current) if (planned.get(from) !== to) result.unfold.push({ from, to });
  for (const [from, to] of planned) if (current.get(from) !== to) result.fold.push({ from, to });
  return result;
}

// ---- recent-files switcher -------------------------------------------------

// Quick switcher clone that keeps the list in modified-time order: newest file
// first, always — a query only filters, it never re-ranks (that is the whole
// point of this modal, so no fuzzy score sorting here).
class RecentFilesModal extends SuggestModal {
  constructor(app) {
    super(app);
    this.limit = 100;
    this.setPlaceholder('Recently modified files…');
    this.setInstructions([
      { command: '↑↓', purpose: 'navigate' },
      { command: '↵', purpose: 'open' },
      { command: 'Mod ↵', purpose: 'open in new tab' },
      { command: 'esc', purpose: 'dismiss' },
    ]);
  }

  // All openable files like the core switcher does, minus the ones excluded in
  // Settings → Files & Links (here: `files/`), so attachments do not flood the
  // top of an mtime-sorted list.
  files() {
    const mc = this.app.metadataCache;
    const ignored = typeof mc.isUserIgnored === 'function' ? p => mc.isUserIgnored(p) : () => false;
    return this.app.vault.getFiles()
      .filter(f => !ignored(f.path))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);
  }

  getSuggestions(query) {
    const files = this.files();
    const q = query.trim();
    if (!q) return files.map(file => ({ file, match: null }));

    const fuzzy = prepareFuzzySearch(q);
    const out = [];
    for (const file of files) {
      // match on the path so «Log/2026» narrows by folder too
      if (!fuzzy(file.path.replace(/\.md$/, ''))) continue;
      out.push({ file, match: fuzzy(file.basename) });
    }
    return out;
  }

  renderSuggestion(item, el) {
    const content = el.createDiv({ cls: 'suggestion-content' });
    const title = content.createDiv({ cls: 'suggestion-title' });
    const name = item.file.extension === 'md' ? item.file.basename : item.file.name;
    renderResults(title, name, item.match || { score: 0, matches: [] });

    const dir = item.file.parent && item.file.parent.path !== '/' ? item.file.parent.path : '';
    const when = moment(item.file.stat.mtime).format('YYYY-MM-DD HH:mm');
    content.createDiv({ cls: 'suggestion-note', text: dir ? `${when} · ${dir}` : when });
  }

  onChooseSuggestion(item, evt) {
    this.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(item.file);
  }
}

// ---- open a Claude Code session from `- Сессия <имя>` ----------------------

// A list item `<indent>- Сессия <name> …` (written by the sess2task skill).
// The name is the first token after «Сессия»; for `<uuid> (title)` that is
// the uuid. Returns { name, from, to } — the name's char range in the line —
// or null when the line is not such an item.
const SESSION_RE = /^([ \t]*[-*+][ \t]+Сессия[ \t]+)(\S+)/;
function parseSessionLine(line) {
  const m = SESSION_RE.exec(line);
  if (!m) return null;
  return { name: m[2], from: m[1].length, to: m[1].length + m[2].length };
}

// Same rule for the rendered text of a list item (reading mode): the item's
// own text starts with «Сессия <name>». Returns { name, from, to } or null.
const SESSION_TEXT_RE = /^([ \t]*Сессия[ \t]+)(\S+)/;
function parseSessionText(text) {
  const m = SESSION_TEXT_RE.exec(text);
  if (!m) return null;
  return { name: m[2], from: m[1].length, to: m[1].length + m[2].length };
}

const SESSION_LINK_CLS = 'tasks-mover-session-link';

// ---- «Сделать задачу» --------------------------------------------------------

const OPEN_TOP_TASK_RE = /^- \[ \] /;
// Tasks plugin markers: created / due / done date
const TASK_DATE_RE = /[ \t]*(?:➕|📅|✅)️?[ \t]*\d{4}-\d{2}-\d{2}/gu;
// Submenu items of «Сделать задачу» for a task without a session, in menu
// order. The prompt starts with /do-task <task>: a command at the start of the
// message is invoked more reliably. do-task prepares the task itself when it
// has no context note yet, so no mode asks for /prepare-task; the simple mode
// skips the preparation. No mode asks for /session-rename: w11m names the new
// session from the task text (nameText, `-head` for the /head-session modes).
const TASK_DO_PREFIX = '/do-task ';
const TASK_DO_MODES = [
  { id: 'simple', title: 'Простая задача', suffix: ', без prepare-task, /sess2task' },
  { id: 'complex', title: 'Сложная задача', suffix: ', /head-session autoclose background, /sess2task' },
  { id: 'autopilot', title: 'Автопилот', suffix: ', /head-session ap autoclose background, /sess2task' },
  { id: 'brainstorm-autopilot', title: 'Brainstorming + Автопилот', suffix: ', /brainstorming, /head-session ap autoclose background, /sess2task' },
];

// An open (`- [ ] `) task at indent 0 — subtasks and done tasks do not count.
function isOpenTopTask(line) {
  return OPEN_TOP_TASK_RE.test(line || '');
}

// The session recorded under the task that owns line idx: the last
// `Сессия <name>` item in its block (getBlock), or null.
function findTaskSession(lines, idx) {
  const editor = { getLine: i => lines[i], lineCount: () => lines.length };
  const block = getBlock(editor, idx);
  if (!block) return null;
  let name = null;
  for (let i = block.startLine + 1; i < block.endLine; i++) {
    const s = parseSessionLine(lines[i]);
    if (s) name = s.name;
  }
  return name;
}

// The task text without the checkbox and the Tasks date markers.
function taskDoText(line) {
  return String(line || '')
    .replace(OPEN_TOP_TASK_RE, '')
    .replace(TASK_DATE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Prompt for a new session: /do-task, the task text, plus the suffix of the mode
// (TASK_DO_MODES id, default 'simple'). '' when no text is left or the mode is
// unknown.
function taskDoPrompt(line, modeId = 'simple') {
  const mode = TASK_DO_MODES.find(m => m.id === modeId);
  if (!mode) return '';
  const text = taskDoText(line);
  return text ? TASK_DO_PREFIX + text + mode.suffix : '';
}

// What «Сделать задачу» does for the line idx of fileName, or null when the
// item is not shown: { kind: 'session', name } — open it;
// { kind: 'new', modes: [{ id, title, prompt, nameText, nameHead, background }] } — a submenu,
// one item a mode.
function taskDoTarget({ fileName, lines, idx, alive, projectCwd }) {
  if (fileName !== 'tasks.md' || alive !== true) return null;
  if (!isOpenTopTask(lines[idx])) return null;
  const name = findTaskSession(lines, idx);
  if (name) return { kind: 'session', name };
  if (!String(projectCwd || '').trim()) return null;
  if (!taskDoPrompt(lines[idx])) return null;
  const modes = TASK_DO_MODES.map(m => ({
    id: m.id,
    title: m.title,
    prompt: taskDoPrompt(lines[idx], m.id),
    nameText: taskDoText(lines[idx]),
    nameHead: m.suffix.includes('/head-session'),
    background: m.suffix.includes(' background'),
  }));
  return { kind: 'new', modes };
}

// The model a click or Enter on a mode asks for: altModel with Ctrl or Cmd
// held, '' otherwise (the request then carries no model).
function altModelFor(evt, altModel) {
  return evt && (evt.ctrlKey || evt.metaKey) ? String(altModel || '').trim() : '';
}

// The mode items of «Сделать задачу», shared by the right-click submenu and
// the hotkey menu.
function addTaskDoItems(plugin, menu, modes) {
  for (const mode of modes) {
    menu.addItem(item => item
      .setTitle(mode.title)
      .onClick(evt => startTaskSession(plugin, mode, altModelFor(evt, plugin.settings.altModel))));
  }
  // Obsidian binds Enter in a menu without modifiers only; not in the public
  // API, so without it Ctrl+Enter just does nothing
  if (menu.scope && typeof menu.onEnter === 'function') {
    menu.scope.register(['Mod'], 'Enter', evt => menu.onEnter(evt));
  }
  const model = String(plugin.settings.altModel || '').trim();
  if (!model) return;
  const key = Platform && Platform.isMacOS ? 'Cmd' : 'Ctrl';
  menu.addItem(item => item.setTitle(`${key} - ${model}`).setDisabled(true));
}

// Show a menu at the caret; fall back to the viewport centre.
function showMenuAtCaret(menu, editor) {
  const cm = editor.cm;
  const pos = editor.posToOffset(editor.getCursor());
  const c = cm && cm.coordsAtPos ? cm.coordsAtPos(pos) : null;
  if (c) menu.showAtPosition({ x: c.left, y: c.bottom });
  else menu.showAtPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
}

// ---- copy a report item into «## Главное» -----------------------------------

const MAIN_HDR = '## Главное';
const DONE_HDR = '## Сделал';
const REPORT_START = '<!-- weekly-report:start -->';
const REPORT_NAME_RE = /^\d{4}-\d{2}(-\d{2})?\.md$/;   // weekly YYYY-MM-DD, monthly YYYY-MM
const HEADING_RE = /^#{1,6}\s/;

// A weekly or monthly report: a file under the reports folder (subfolders
// too) named YYYY-MM-DD.md or YYYY-MM.md.
function isReportFile(path, reportsFolder) {
  const folder = String(reportsFolder || '').replace(/^\/+|\/+$/g, '');
  if (!folder || !path.startsWith(folder + '/')) return false;
  return REPORT_NAME_RE.test(path.slice(path.lastIndexOf('/') + 1));
}

// What Ctrl+Shift+X does in this file: 'move' — the task files (unchanged
// behaviour), 'report' — copy into «## Главное», null — nothing.
function moveTaskMode(file, reportsFolder) {
  if (!file) return null;
  if (FILES.includes(file.name)) return 'move';
  if (isReportFile(file.path, reportsFolder)) return 'report';
  return null;
}

// end of the YAML frontmatter (index of the first line after it), 0 if none
function frontmatterEnd(lines) {
  if (lines[0] !== '---') return 0;
  for (let i = 1; i < lines.length; i++) if (lines[i] === '---') return i + 1;
  return 0;
}

const squash = s => s.replace(/\s+/g, '');

// Copy the list item at lineIdx (without its children, as a top-level `- `
// item) to the end of the «## Главное» list. Returns { lines, at, insert } —
// the new lines and the splice (insert `insert` before line `at`) — or
// { error: 'not-list' | 'in-main' | 'duplicate' }. `lines` is not mutated.
function copyToMain(lines, lineIdx) {
  const line = lines[lineIdx];
  const m = line === undefined || lineIdx < frontmatterEnd(lines) ? null : line.match(LIST_RE);
  const text = m ? line.slice(m[0].length).trim() : '';
  if (!text) return { error: 'not-list' };
  const item = `- ${text}`;

  const sectionEnd = from => {
    let j = from;
    while (j < lines.length && !HEADING_RE.test(lines[j]) && !lines[j].startsWith('<!--')) j++;
    return j;
  };

  let at, insert;
  const mainHdr = lines.indexOf(MAIN_HDR);
  if (mainHdr !== -1) {
    const mainEnd = sectionEnd(mainHdr + 1);
    if (lineIdx > mainHdr && lineIdx < mainEnd) return { error: 'in-main' };
    for (let i = mainHdr + 1; i < mainEnd; i++) {
      const lm = lines[i].match(LIST_RE);
      if (lm && squash(lines[i].slice(lm[0].length)) === squash(text)) return { error: 'duplicate' };
    }
    // end of the list: last item/child line before a blank line or a heading
    let i = mainHdr + 1;
    while (i < mainEnd && lines[i].trim() === '') i++;
    if (i < mainEnd && LIST_RE.test(lines[i])) {
      while (i < mainEnd && lines[i].trim() !== '') i++;
      at = i;
    } else {
      at = mainHdr + 1;
    }
    insert = [item];
  } else {
    const done = lines.indexOf(DONE_HDR);
    const start = lines.indexOf(REPORT_START);
    const h1 = lines.findIndex(l => /^# /.test(l));
    if (done !== -1) at = done;
    else if (start !== -1) at = start + 1;
    else if (h1 !== -1) at = h1 + 1 < lines.length && lines[h1 + 1].trim() === '' ? h1 + 2 : h1 + 1;
    else at = frontmatterEnd(lines);
    insert = [MAIN_HDR, item];
  }
  // keep a blank line between the list and whatever follows it
  if (at < lines.length && lines[at].trim() !== '') insert.push('');
  return { lines: [...lines.slice(0, at), ...insert, ...lines.slice(at)], at, insert };
}

// Apply copyToMain to the editor as one change (keeps the caret and undo).
function copyToMainInEditor(editor) {
  const lines = [];
  for (let i = 0; i < editor.lineCount(); i++) lines.push(editor.getLine(i));
  const r = copyToMain(lines, editor.getCursor().line);
  if (r.error === 'duplicate') { new Notice('уже в Главном'); return; }
  if (r.error) return;
  const last = editor.lastLine();
  if (r.at > last) {
    editor.replaceRange('\n' + r.insert.join('\n'), { line: last, ch: editor.getLine(last).length });
  } else {
    editor.replaceRange(r.insert.join('\n') + '\n', { line: r.at, ch: 0 });
  }
  new Notice('скопировано в Главное');
}

// May the command run here: a list item outside «## Главное» (a duplicate
// still counts — running it then says «already there»).
function canCopyToMain(editor) {
  const lines = [];
  for (let i = 0; i < editor.lineCount(); i++) lines.push(editor.getLine(i));
  const r = copyToMain(lines, editor.getCursor().line);
  return r.error !== 'not-list' && r.error !== 'in-main';
}

async function openSession(plugin, name) {
  const url = sessionOpenUrl(plugin);
  try {
    // requestUrl, not fetch: the w11m endpoint answers no CORS preflight
    const res = await requestUrl({
      url,
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ id: name, action: 'terminal' }),
      throw: false,
    });
    if (res.status === 200) { new Notice(`Opening ${name}`); return; }
    let msg = '';
    try { msg = (res.json && res.json.error) || ''; } catch (e) { /* not json */ }
    if (!msg) { try { msg = (res.text || '').slice(0, 200); } catch (e) { /* noop */ } }
    new Notice(`Open session ${name} failed: HTTP ${res.status}${msg ? ` — ${msg}` : ''}`, 8000);
  } catch (e) {
    new Notice(`Open session ${name} failed: ${(e && e.message) || e}`, 8000);
  }
}

function sessionOpenUrl(plugin) {
  return (plugin.settings.sessionOpenUrl || '').trim() || DEFAULT_SETTINGS.sessionOpenUrl;
}

// Root of the w11m server behind sessionOpenUrl: any HTTP answer there
// (w11m says 405 to a GET) means it is up.
function w11mRootUrl(url) {
  try { return new URL(url).origin + '/'; } catch (e) { return null; }
}

// New Claude Code session in projectCwd that starts with mode.prompt (w11m
// `terminal-prompt`: `claude -- "<prompt>"`). w11m names it from nameText and
// with background opens its window hidden; an older one ignores these fields.
// model '' = not sent, the session takes the default model.
async function startTaskSession(plugin, { prompt, nameText, nameHead, background }, model = '') {
  const cwd = (plugin.settings.projectCwd || '').trim();
  try {
    const res = await requestUrl({
      url: sessionOpenUrl(plugin),
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ action: 'terminal-prompt', cwd, prompt, nameText, nameHead, background, model: model || undefined }),
      throw: false,
    });
    if (res.status === 200) { new Notice(`Сделать: новая сессия${model ? ` (${model})` : ''}`); return; }
    let msg = '';
    try { msg = (res.json && res.json.error) || ''; } catch (e) { /* not json */ }
    if (!msg) { try { msg = (res.text || '').slice(0, 200); } catch (e) { /* noop */ } }
    new Notice(`Сделать задачу: HTTP ${res.status}${msg ? ` — ${msg}` : ''}`, 8000);
  } catch (e) {
    new Notice(`Сделать задачу: ${(e && e.message) || e}`, 8000);
  }
}

// Live Preview / source mode: mark the name as a link, open on click.
// Live Preview opens on a plain click (like a rendered link); source mode
// keeps a plain click for the caret and opens on Ctrl/Cmd+click.
function sessionEditorExtension(plugin) {
  if (!cmView || !cmState) return [];
  const { ViewPlugin, Decoration, EditorView } = cmView;
  const mark = Decoration.mark({
    class: `external-link ${SESSION_LINK_CLS}`,
    attributes: {
      style: 'cursor: pointer; color: var(--link-external-color)',
      title: 'Open Claude Code session',
    },
  });

  const build = view => {
    const builder = new cmState.RangeSetBuilder();
    for (const { from, to } of view.visibleRanges) {
      let pos = from;
      while (pos <= to) {
        const line = view.state.doc.lineAt(pos);
        const s = parseSessionLine(line.text);
        if (s) builder.add(line.from + s.from, line.from + s.to, mark);
        pos = line.to + 1;
      }
    }
    return builder.finish();
  };

  const viewPlugin = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view); }
    update(u) { if (u.docChanged || u.viewportChanged) this.decorations = build(u.view); }
  }, { decorations: v => v.decorations });

  const clicks = EditorView.domEventHandlers({
    mousedown(evt, view) {
      if (evt.button !== 0) return false;
      const el = evt.target instanceof Element ? evt.target.closest(`.${SESSION_LINK_CLS}`) : null;
      if (!el) return false;
      const live = editorLivePreviewField ? view.state.field(editorLivePreviewField, false) : true;
      if (!live && !Keymap.isModEvent(evt)) return false;

      const pos = view.posAtDOM(el);
      const s = parseSessionLine(view.state.doc.lineAt(pos).text);
      if (!s) return false;
      evt.preventDefault();
      openSession(plugin, s.name);
      return true;
    },
  });

  // high precedence so Obsidian's own link/caret mousedown can't swallow it
  return [viewPlugin, cmState.Prec ? cmState.Prec.high(clicks) : clicks];
}

// Reading mode: wrap the name of every `Сессия <name>` list item in a link.
function sessionPostProcessor(plugin) {
  return el => {
    for (const li of el.querySelectorAll('li')) {
      // the item's own first non-blank text node: skip Obsidian's bullet /
      // collapse-indicator elements, descend into a loose-list <p>, stop at a
      // nested list or any other inline element (the item text starts there)
      const firstText = host => {
        for (const n of host.childNodes) {
          if (n.nodeType === 3) { if (n.textContent.trim()) return { host, node: n }; continue; }
          if (n.nodeType !== 1) continue;
          if (n.tagName === 'P') return firstText(n);
          if (n.tagName === 'UL' || n.tagName === 'OL') return null;
          if (n.tagName === 'DIV' || (n.tagName === 'SPAN' && !n.textContent.trim())) continue;
          return null;
        }
        return null;
      };
      const found = firstText(li);
      if (!found) continue;
      const { host, node } = found;
      const s = parseSessionText(node.textContent);
      if (!s) continue;

      const text = node.textContent;
      const a = document.createElement('a');
      a.className = `external-link ${SESSION_LINK_CLS}`;
      a.textContent = s.name;
      a.title = 'Open Claude Code session';
      a.style.cursor = 'pointer';
      a.addEventListener('click', evt => {
        evt.preventDefault();
        evt.stopPropagation();
        openSession(plugin, s.name);
      });
      host.insertBefore(document.createTextNode(text.slice(0, s.from)), node);
      host.insertBefore(a, node);
      node.textContent = text.slice(s.to);
    }
  };
}

// ---- task views: the editor layer -------------------------------------------

const TASK_VIEW_FILES = ['tasks.md', 'projects.md', 'tasks-future.md'];

// editor state as foldPlan takes it: lines and { from, to } fold lines
function viewSnapshot(state) {
  const folds = [];
  for (const it = foldedRanges(state).iter(); it.value; it.next()) {
    folds.push({ from: state.doc.lineAt(it.from).number - 1, to: state.doc.lineAt(it.to).number - 1 });
  }
  return { lines: state.doc.toString().split('\n'), folds };
}

function planEffects(state, plan) {
  const effects = [];
  // a fold is removed by its exact offsets, take them from the state
  const drop = new Set(plan.unfold.map(f => `${f.from}:${f.to}`));
  for (const it = foldedRanges(state).iter(); it.value; it.next()) {
    const key = `${state.doc.lineAt(it.from).number - 1}:${state.doc.lineAt(it.to).number - 1}`;
    if (drop.has(key)) effects.push(unfoldEffect.of({ from: it.from, to: it.to }));
  }
  const eol = line => state.doc.line(line + 1).to;
  for (const f of plan.fold) effects.push(foldEffect.of({ from: eol(f.from), to: eol(f.to) }));
  return effects;
}

// In TASK_VIEW_FILES: hide old done tasks behind a «Показать ещё» row and keep
// one task unfolded. Only the view: nothing here changes the text.
function taskViewExtension(plugin) {
  if (!cmView || !cmState || !foldEffect || !editorInfoField) return [];
  const { EditorView, Decoration, WidgetType } = cmView;
  const { EditorState, StateField, StateEffect, Annotation } = cmState;

  const init = StateEffect.define();    // the file path; starts the view
  const toggle = StateEffect.define();  // show or hide the done tasks
  const refresh = StateEffect.define(); // a setting changed
  const own = Annotation.define();      // our folds, not to be planned again

  class ToggleWidget extends WidgetType {
    constructor(count, expanded) {
      super();
      this.count = count;
      this.expanded = expanded;
    }

    eq(other) { return other.count === this.count && other.expanded === this.expanded; }

    toDOM(view) {
      const el = document.createElement('div');
      el.className = 'tasks-mover-done-toggle';
      el.setAttribute('role', 'button');
      el.textContent = hiddenLabel(this.count, this.expanded);
      el.style.cssText = 'cursor: pointer; color: var(--text-muted); font-size: var(--font-ui-small)';
      // keep the caret where it is
      el.addEventListener('mousedown', evt => evt.preventDefault());
      el.addEventListener('click', evt => {
        evt.preventDefault();
        view.dispatch({ effects: toggle.of(!this.expanded) });
      });
      return el;
    }

    ignoreEvent() { return true; }
  }

  const off = {
    ready: false, path: '', expanded: false,
    deco: Decoration.none, hidden: Decoration.none, atomic: Decoration.none,
  };
  const skipped = Decoration.mark({});
  const fileOf = state => {
    const info = state.field(editorInfoField, false);
    return info && info.file ? info.file.path : '';
  };

  const build = (state, path, expanded) => {
    const deco = [];
    const hidden = [];
    const atomic = [];
    for (const run of hiddenRuns(state.doc.toString().split('\n'), plugin.settings.visibleDone)) {
      const from = state.doc.line(run.from + 1).from;
      const widget = new ToggleWidget(run.count, expanded);
      if (expanded) {
        deco.push(Decoration.widget({ widget, block: true, side: -1 }).range(from));
      } else {
        const range = Decoration.replace({ widget, block: true }).range(from, state.doc.line(run.to + 1).to);
        deco.push(range);
        hidden.push(range);
        // one position wider: the arrows go from the line before to the line
        // after, not to the block's ends (and into a fold inside it)
        atomic.push(skipped.range(Math.max(0, range.from - 1), Math.min(state.doc.length, range.to + 1)));
      }
    }
    return {
      ready: true, path, expanded,
      deco: Decoration.set(deco), hidden: Decoration.set(hidden), atomic: Decoration.set(atomic),
    };
  };

  const touches = (ranges, from, to) => {
    let found = false;
    ranges.between(from, to, () => { found = true; });
    return found;
  };

  // Did the transaction take the user into the hidden part? A selection there
  // (search, link), an edit that moved the caret's line there (Tab, «move up»),
  // or a scroll there: the in-file search only highlights and scrolls while its
  // panel is open. The caret may be there already when a link opens the file.
  const goesInside = (tr, hidden) => {
    if (tr.isUserEvent('set')) return false;
    // Position 0 never counts: every file opens there, and the arrows stop there
    // when the block is at the top of the file.
    if (tr.selection || tr.docChanged || tr.effects.some(e => e.is(init))) {
      const head = tr.state.selection.main.head;
      if (head > 0 && touches(hidden, head, head)) return true;
    }
    // a scrollIntoView effect (CodeMirror's ScrollTarget), not a restored scroll
    return tr.effects.some(e => e.value && e.value.range && e.value.isSnapshot === false
      && e.value.range.to > 0 && touches(hidden, e.value.range.from, e.value.range.to));
  };

  const field = StateField.define({
    create: () => off,
    update(value, tr) {
      let { ready, path, expanded } = value;
      let stale = tr.docChanged;
      for (const e of tr.effects) {
        if (e.is(init)) { ready = true; path = e.value; expanded = false; stale = true; }
        else if (e.is(toggle)) { expanded = e.value; stale = true; }
        else if (e.is(refresh)) stale = true;
      }
      // the pane has moved on to another file
      if (!ready || fileOf(tr.state) !== path) return off;
      const next = stale ? build(tr.state, path, expanded) : value;
      return !next.expanded && goesInside(tr, next.hidden) ? build(tr.state, path, true) : next;
    },
    provide: f => [
      EditorView.decorations.from(f, value => value.deco),
      EditorView.atomicRanges.of(view => view.state.field(f).atomic),
    ],
  });

  // Typing or deleting must not touch what is not on screen: show it instead.
  // Commands and Outliner edit without a userEvent: they are stopped when the
  // selection they work on reaches into the hidden part. A reload is never.
  const guard = EditorState.transactionFilter.of(tr => {
    if (!tr.docChanged || ['set', 'undo', 'redo'].some(e => tr.isUserEvent(e))) return tr;
    const value = tr.startState.field(field, false);
    if (!value || !value.ready) return tr;
    const typed = ['input', 'delete', 'move'].some(e => tr.isUserEvent(e));
    if (!typed && !tr.startState.selection.ranges.some(r => !r.empty && touches(value.hidden, r.from, r.to))) return tr;
    let touched = false;
    tr.changes.iterChangedRanges((from, to) => {
      value.hidden.between(from, to, () => { touched = true; });
    });
    return touched ? { effects: toggle.of(true) } : tr;
  });

  // Outliner's own Backspace, Delete and ArrowLeft reach into the neighbour
  // line: its edits carry no userEvent (the guard does not see them), its caret
  // lands inside the block. The keys are handled here when next to it.
  // Backward: before the text of the line under a hidden block; forward: at the
  // end of the line over it. Returns the block's start, or -1.
  const edge = (view, forward) => {
    const value = view.state.field(field, false);
    const { selection, doc } = view.state;
    if (!value || !value.ready || selection.ranges.length > 1 || !selection.main.empty) return -1;
    const { head } = selection.main;
    const line = doc.lineAt(head);
    const marker = line.text.match(LIST_RE);
    const next = forward ? line.to + 1 : line.from - 1;
    const atEdge = forward ? head === line.to : head <= line.from + (marker ? marker[0].length : 0);
    let block = -1;
    if (atEdge && next >= 0 && next <= doc.length) {
      value.hidden.between(next, next, from => { block = from; });
    }
    return block;
  };
  const show = forward => view => {
    if (edge(view, forward) === -1) return false;
    view.dispatch({ effects: toggle.of(true) });
    return true;
  };
  const jumpBack = view => {
    const block = edge(view, false);
    if (block === -1) return false;
    // a block at the top of the file: nowhere to go, Outliner would step inside
    if (block > 0) view.dispatch({ selection: { anchor: block - 1 }, scrollIntoView: true, userEvent: 'select' });
    return true;
  };
  const upAtTop = view => {
    const value = view.state.field(field, false);
    if (!value || !value.ready) return false;
    let end = -1;
    value.hidden.between(0, 0, (from, to) => { end = to; });
    const sel = view.state.selection.main;
    // moveVertically: a wrapped line under the block still has rows to go up
    return end !== -1 && sel.empty && view.moveVertically(sel, false).head <= end;
  };
  const keys = cmState.Prec.highest(cmView.keymap.of([
    { key: 'Backspace', run: show(false) },
    { key: 'Delete', run: show(true) },
    { key: 'ArrowUp', run: upAtTop },
    { key: 'ArrowLeft', run: jumpBack },
    { win: 'Ctrl-ArrowLeft', linux: 'Ctrl-ArrowLeft', run: jumpBack },
  ]));

  // Folds are planned once per batch of synchronous transactions: a move, and
  // Outliner's unfold - edit - fold again, are one change, not several.
  const pending = new WeakMap(); // EditorView → { start, external, history }
  const flush = view => {
    const batch = pending.get(view);
    pending.delete(view);
    const value = view.state.field(field, false);
    if (!batch || !value || !value.ready || batch.start.field(field, false)?.path !== value.path) return;
    const caret = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
    const plan = foldPlan(viewSnapshot(batch.start), viewSnapshot(view.state), {
      // undo and redo bring text back, not folds: keep them as for a reload
      external: batch.external || batch.history,
      caret,
      singleOpen: plugin.settings.singleOpen,
    });
    // an undo puts the caret where the change was: do not fold over it
    if (batch.history) plan.fold = plan.fold.filter(f => !(caret > f.from && caret <= f.to));
    const effects = planEffects(view.state, plan);
    if (effects.length) view.dispatch({ effects, annotations: own.of(true) });
  };

  const listener = EditorView.updateListener.of(update => {
    const value = update.state.field(field, false);
    if (!value || !value.ready) return;
    if (update.transactions.some(tr => tr.annotation(own))) return;
    if (!update.docChanged && foldedRanges(update.startState) === foldedRanges(update.state)) return;
    let batch = pending.get(update.view);
    if (!batch) {
      batch = { start: update.startState, external: false, history: false };
      pending.set(update.view, batch);
      queueMicrotask(() => flush(update.view));
    }
    // Obsidian reloading a file changed on disk
    if (update.transactions.some(tr => tr.isUserEvent('set'))) batch.external = true;
    if (update.transactions.some(tr => tr.isUserEvent('undo') || tr.isUserEvent('redo'))) batch.history = true;
  });

  plugin.taskView = { field, init, refresh, own };
  return [field, guard, keys, listener];
}

// Panes showing one of TASK_VIEW_FILES
function taskViewPanes(plugin) {
  return plugin.app.workspace.getLeavesOfType('markdown')
    .map(leaf => leaf.view)
    .filter(view => view.file && TASK_VIEW_FILES.includes(view.file.path) && view.editor && view.editor.cm);
}

// A file just opened in a pane: fold all its tasks and hide the old done ones.
// A pane already set up is left as the user has it.
function initTaskViews(plugin) {
  const tv = plugin.taskView;
  if (!tv) return;
  for (const view of taskViewPanes(plugin)) {
    const { cm } = view.editor;
    const value = cm.state.field(tv.field, false);
    if (!value || (value.ready && value.path === view.file.path)) continue;
    const empty = { lines: [], folds: [] };
    const plan = foldPlan(empty, viewSnapshot(cm.state), { external: true, caret: 0, singleOpen: false });
    // a link has put the caret into a task's subitems: leave that one open
    const caret = cm.state.doc.lineAt(cm.state.selection.main.head).number - 1;
    plan.fold = plan.fold.filter(f => !(caret > f.from && caret <= f.to));
    cm.dispatch({
      effects: [...planEffects(cm.state, plan), tv.init.of(view.file.path)],
      annotations: tv.own.of(true),
    });
  }
}

function refreshTaskViews(plugin) {
  if (!plugin.taskView) return;
  for (const view of taskViewPanes(plugin)) {
    view.editor.cm.dispatch({ effects: plugin.taskView.refresh.of(null) });
  }
}

class TasksMoverSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName('Session open URL')
      .setDesc('POST {"id": "<name>", "action": "terminal"} here when a «Сессия <name>» line is clicked.')
      .addText(t => t
        .setPlaceholder(DEFAULT_SETTINGS.sessionOpenUrl)
        .setValue(this.plugin.settings.sessionOpenUrl)
        .onChange(async v => {
          this.plugin.settings.sessionOpenUrl = v.trim() || DEFAULT_SETTINGS.sessionOpenUrl;
          await this.plugin.saveData(this.plugin.settings);
        }));
    new Setting(containerEl)
      .setName('Reports folder')
      .setDesc('Weekly (YYYY-MM-DD.md) and monthly (YYYY-MM.md) reports live here. In them Move task (Ctrl+Shift+X) copies the list item under the cursor into «## Главное».')
      .addText(t => t
        .setPlaceholder(DEFAULT_SETTINGS.reportsFolder)
        .setValue(this.plugin.settings.reportsFolder)
        .onChange(async v => {
          this.plugin.settings.reportsFolder = v.trim() || DEFAULT_SETTINGS.reportsFolder;
          await this.plugin.saveData(this.plugin.settings);
        }));
    new Setting(containerEl)
      .setName('Project directory for new sessions')
      .setDesc('«Сделать задачу» starts a new Claude Code session here (path on the machine where sessions run) for a tasks.md task without a «Сессия <name>» item. Empty: the item appears only on tasks that already have a session.')
      .addText(t => t
        .setPlaceholder('/path/to/vault')
        .setValue(this.plugin.settings.projectCwd)
        .onChange(async v => {
          this.plugin.settings.projectCwd = v.trim();
          await this.plugin.saveData(this.plugin.settings);
        }));
    new Setting(containerEl)
      .setName('Alternative model')
      .setDesc('Ctrl+click (Cmd on macOS) or Ctrl+Enter on a «Сделать задачу» mode starts the session with this model. Empty: Ctrl does nothing special.')
      .addText(t => t
        .setPlaceholder(DEFAULT_SETTINGS.altModel)
        .setValue(this.plugin.settings.altModel)
        .onChange(async v => {
          this.plugin.settings.altModel = v.trim();
          await this.plugin.saveData(this.plugin.settings);
        }));
    new Setting(containerEl)
      .setName('Done tasks on screen')
      .setDesc('In tasks.md, projects.md and tasks-future.md, how many of the lowest done tasks in a row stay visible; the rest hide behind «Показать ещё». 0: hide none.')
      .addText(t => t
        .setPlaceholder(String(DEFAULT_SETTINGS.visibleDone))
        .setValue(String(this.plugin.settings.visibleDone))
        .onChange(async v => {
          const n = v.trim() === '' ? DEFAULT_SETTINGS.visibleDone : Number(v);
          if (!Number.isInteger(n) || n < 0) return;
          this.plugin.settings.visibleDone = n;
          await this.plugin.saveData(this.plugin.settings);
          refreshTaskViews(this.plugin);
        }));
    new Setting(containerEl)
      .setName('One task unfolded')
      .setDesc('Unfolding a task (or giving it its first subitem) folds the other ones. «Unfold all» keeps them all open.')
      .addToggle(t => t
        .setValue(this.plugin.settings.singleOpen)
        .onChange(async v => {
          this.plugin.settings.singleOpen = v;
          await this.plugin.saveData(this.plugin.settings);
        }));
  }
}

// ---- plugin ---------------------------------------------------------------

module.exports = class TasksMoverPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.addSettingTab(new TasksMoverSettingTab(this.app, this));

    // «Сделать задачу» shows only while w11m answers. editor-menu is
    // synchronous, so the menu reads the last known state and re-checks in
    // the background for next time.
    this.w11mAlive = false;
    this.checkW11m();
    this.registerInterval(window.setInterval(() => this.checkW11m(), 60 * 1000));
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      if (!view || !view.file || view.file.name !== 'tasks.md') return;
      this.checkW11m();
      const target = taskDoTarget({
        fileName: view.file.name,
        lines: editor.getValue().split('\n'),
        idx: editor.getCursor().line,
        alive: this.w11mAlive,
        projectCwd: this.settings.projectCwd,
      });
      if (!target) return;
      menu.addItem(item => {
        item.setTitle('Сделать задачу');
        item.setIcon('play');
        if (target.kind === 'session') {
          item.onClick(() => openSession(this, target.name));
          return;
        }
        addTaskDoItems(this, item.setSubmenu(), target.modes);
      });
    }));

    this.addCommand({
      id: 'do-task',
      name: 'Сделать задачу',
      icon: 'play',
      // capital C: Obsidian matches key against the key code's letter case
      // sensitively, a lowercase one misses on a non-Latin layout
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'C' }],
      editorCheckCallback: (checking, editor, ctx) => {
        const fileName = ctx.file && ctx.file.name;
        const lines = editorLines(editor);
        const idx = editor.getCursor().line;
        if (fileName !== 'tasks.md' || !isOpenTopTask(lines[idx])) return false;
        if (checking) return true;

        // alive: with w11m down the person gets the request error, not silence
        const { projectCwd } = this.settings;
        const target = taskDoTarget({ fileName, lines, idx, alive: true, projectCwd });
        if (!target) {
          if (!String(projectCwd || '').trim()) {
            new Notice('Сделать задачу: в настройках tasks-mover не задан Project directory for new sessions');
          }
        } else if (target.kind === 'session') {
          openSession(this, target.name);
        } else {
          const menu = new Menu();
          addTaskDoItems(this, menu, target.modes);
          showMenuAtCaret(menu, editor);
        }
        return true;
      },
    });

    this.registerEditorExtension(sessionEditorExtension(this));
    this.registerMarkdownPostProcessor(sessionPostProcessor(this));

    this.addCommand({
      id: 'open-session-on-line',
      name: 'Open session on this line',
      icon: 'terminal',
      editorCheckCallback: (checking, editor) => {
        const s = parseSessionLine(editor.getLine(editor.getCursor().line));
        if (!s) return false;
        if (!checking) openSession(this, s.name);
        return true;
      },
    });

    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor) => {
      const s = parseSessionLine(editor.getLine(editor.getCursor().line));
      if (!s) return;
      menu.addItem(item => {
        item.setTitle(`Open session ${s.name}`);
        item.setIcon('terminal');
        item.onClick(() => openSession(this, s.name));
      });
    }));

    this.addCommand({
      id: 'insert-created-date',
      name: 'Insert created date ( ➕ YYYY-MM-DD )',
      icon: 'calendar-plus',
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'd' }],
      editorCallback: editor => {
        editor.replaceSelection(' ➕ ' + moment().format('YYYY-MM-DD'));
      },
    });

    this.addCommand({
      id: 'open-recent-files',
      name: 'Open file by modified time…',
      icon: 'clock',
      hotkeys: [
        { modifiers: ['Mod', 'Shift'], key: 'o' },
        { modifiers: ['Mod', 'Shift'], key: 'щ' },
      ],
      callback: () => new RecentFilesModal(this.app).open(),
    });

    this.addCommand({
      id: 'reload-plugin',
      name: 'Reload this plugin (tasks-mover)',
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'r' }],
      callback: async () => {
        const id = this.manifest.id;
        const plugins = this.app.plugins;
        await plugins.disablePlugin(id);
        await plugins.enablePlugin(id);
        new Notice(`Reloaded plugin: ${id}`);
      },
    });

    this.addCommand({
      id: 'fold-done-tasks',
      name: 'Fold completed tasks in # Week:',
      editorCallback: editor => {
        const n = foldDoneInWeek(editor);
        if (n === -1) new Notice('Fold API unavailable (@codemirror/language)');
        else new Notice(n ? `Folded ${n} completed task(s)` : 'No completed tasks with children in # Week:');
      },
    });

    this.addCommand({
      id: 'fold-all-lists',
      name: 'Fold all lists',
      icon: 'list-collapse',
      hotkeys: [{ modifiers: ['Alt', 'Mod', 'Shift'], key: '-' }],
      editorCallback: editor => {
        const n = foldAllLists(editor);
        if (n === -1) new Notice('Fold API unavailable (@codemirror/language)');
        else if (!n) new Notice('No list items with children');
      },
    });

    // Task views: set up every pane as it opens one of the task files.
    this.registerEditorExtension(taskViewExtension(this));
    // deferred: the editor is mounted and Obsidian has restored its folds
    const setUp = () => window.setTimeout(() => initTaskViews(this), 100);
    this.registerEvent(this.app.workspace.on('file-open', setUp));
    this.registerEvent(this.app.workspace.on('layout-change', setUp));
    this.app.workspace.onLayoutReady(setUp);

    this.addCommand({
      id: 'split-task-tail-to-child',
      name: 'Split list item tail into child bullet',
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 's' }],
      editorCheckCallback: (checking, editor) => {
        const cur = editor.getCursor();
        const line = editor.getLine(cur.line);
        const marker = line.match(LIST_RE);
        if (!marker) return false;                    // only on a list line
        if (cur.ch <= marker[0].length) return false; // no title left of the cursor

        const dateRe = /\s*➕\s*\d{4}-\d{2}-\d{2}/;
        const after = line.slice(cur.ch);
        // drop the ➕date, then leading separators (dash/dot/comma/colon):
        // « … — url» → «url», «…: детали» → «детали»
        const afterClean = after.replace(dateRe, '').trim().replace(/^[\s.,:;—–-]+/, '');
        if (!afterClean) return false; // nothing to move past the cursor
        if (checking) return true;

        const m = line.match(dateRe);
        const date = m ? '➕ ' + m[0].match(/\d{4}-\d{2}-\d{2}/)[0] : null;
        const title = line.slice(0, cur.ch).replace(dateRe, '').replace(/\s+$/, '');
        const firstLine = date ? `${title} ${date}` : title;
        const childLine = `${marker[1]}\t- ${afterClean}`;

        editor.replaceRange(
          firstLine + '\n' + childLine,
          { line: cur.line, ch: 0 },
          { line: cur.line, ch: line.length }
        );
        editor.setCursor({ line: cur.line, ch: title.length });
        return true;
      },
    });

    this.addCommand({
      id: 'move-task',
      name: 'Move task…',
      icon: 'arrow-right-circle',
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'x' }],
      editorCheckCallback: (checking, editor, ctx) => {
        const file = ctx.file;
        const mode = moveTaskMode(file, this.settings.reportsFolder);
        if (mode === 'report') {
          // in a report: copy the item into «## Главное» instead of moving
          if (!canCopyToMain(editor)) return false;
          if (!checking) copyToMainInEditor(editor);
          return true;
        }
        if (mode !== 'move') return false;
        const block = getMoveBlock(editorLines(editor), editor.getCursor().line, file.name);
        if (!block) return false;
        if (checking) return true;

        const menu = new Menu();
        addMoveItems(this, menu, editor, file, block);
        showMenuAtCaret(menu, editor);
        return true;
      },
    });

    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      const mode = moveTaskMode(view.file, this.settings.reportsFolder);
      if (mode === 'report') {
        if (!canCopyToMain(editor)) return;
        menu.addItem(item => {
          item.setTitle('Copy to Главное');
          item.setIcon('star');
          item.onClick(() => copyToMainInEditor(editor));
        });
        return;
      }
      if (mode !== 'move') return;

      const block = getMoveBlock(editorLines(editor), editor.getCursor().line, view.file.name);
      if (!block) return;

      // A single-level submenu (flat leaves). Obsidian's 3rd-level submenus are
      // buggy (open once, then stick), so positions are inlined into the label.
      menu.addItem(item => {
        item.setTitle(block.copy ? 'Copy subtask' : 'Move');
        item.setIcon(block.copy ? 'copy' : 'arrow-right-circle');
        addMoveItems(this, item.setSubmenu(), editor, view.file, block);
      });
    }));
  }

  // GET the w11m root; any HTTP status = up, a network error = down.
  // One request at a time: a slow answer is not stacked by the timer.
  async checkW11m() {
    if (this.w11mChecking) return;
    const url = w11mRootUrl(sessionOpenUrl(this));
    if (!url) { this.w11mAlive = false; return; }
    this.w11mChecking = true;
    try {
      await requestUrl({ url, method: 'GET', throw: false });
      this.w11mAlive = true;
    } catch (e) {
      this.w11mAlive = false;
    } finally {
      this.w11mChecking = false;
    }
  }
};

// pure helpers, exposed for tests (tests/tasks-mover.test.mjs)
module.exports.parseSessionLine = parseSessionLine;
module.exports.parseSessionText = parseSessionText;
module.exports.isReportFile = isReportFile;
module.exports.moveTaskMode = moveTaskMode;
module.exports.copyToMain = copyToMain;
module.exports.foldsInBlock = foldsInBlock;
module.exports.foldInfoAfterInsert = foldInfoAfterInsert;
module.exports.isOpenTopTask = isOpenTopTask;
module.exports.findTaskSession = findTaskSession;
module.exports.taskDoPrompt = taskDoPrompt;
module.exports.taskDoTarget = taskDoTarget;
module.exports.startTaskSession = startTaskSession;
module.exports.altModelFor = altModelFor;
module.exports.addTaskDoItems = addTaskDoItems;
module.exports.w11mRootUrl = w11mRootUrl;
module.exports.getMoveBlock = getMoveBlock;
module.exports.shiftFoldsForInsertedLine = shiftFoldsForInsertedLine;
module.exports.projectTitle = projectTitle;
module.exports.findInsert = findInsert;
module.exports.tasksPositions = tasksPositions;
module.exports.listItems = listItems;
module.exports.hiddenRuns = hiddenRuns;
module.exports.hiddenLabel = hiddenLabel;
module.exports.foldPlan = foldPlan;
module.exports.addMoveItems = addMoveItems;
