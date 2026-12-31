#!/usr/bin/env bash
# tasks-list: чтение и правка tasks.md. Парная реализация - tasks.ps1,
# вывод обеих совпадает. Потолок: bash 3.2, awk и утилиты BSD.
export LC_ALL=C

die() { printf 'tasks-list: %s\n' "$2" >&2; exit "$1"; }

# Абсолютный путь без "." и "..". Симлинки не раскрываются.
abspath() {
  local p=${1//\\//} out='' part IFS=/
  case $p in /*|?:/*) ;; *) p=$PWD/$p ;; esac
  set -f
  for part in $p; do
    case $part in ''|.) ;; ..) out=${out%/*} ;; *) out=$out/$part ;; esac
  done
  set +f
  case $p in //*) out=/$out ;; /*) ;; *) out=${out#/} ;; esac
  printf '%s' "$out"
}

# Ближайший каталог с tasks.md от $1 вверх.
up() {
  local d=$1
  while :; do
    if [ -f "$d/tasks.md" ]; then printf '%s' "$d"; return 0; fi
    case $d in */*) d=${d%/*} ;; *) return 1 ;; esac
  done
}

# Замок брошен: не менялся дольше минуты.
old() { [ -n "$(find "$1" -maxdepth 0 -mmin +1 2>/dev/null)" ]; }
# Замок - файл, созданный самим bash через noclobber (O_EXCL): mkdir из uutils при
# гонке отдаёт успех двоим (launchpad 2171333). Каталог - замок старого tasks.sh.
take() { [ ! -d "$1" ] && (set -C; : > "$1") 2>/dev/null; }
drop() { rmdir "$1" 2>/dev/null || rm -f "$1"; }

check_text() {
  case $1 in *$'\n'*|*$'\r'*) die 2 "в тексте перевод строки" ;; esac
  case $1 in *[![:space:]]*) ;; *) die 2 "пустой текст" ;; esac
}
check_date() {
  case $1 in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) die 2 "дата не YYYY-MM-DD: $1" ;; esac
}
# Ведущий таб - уровнем глубже, больше одного не бывает.
check_sub() {
  check_text "$1"
  case $1 in $'\t\t'*) die 2 "подпункт глубже одного таба" ;; esac
}
prev_day() {
  local y=$((10#${1:0:4})) m=$((10#${1:5:2})) d=$((10#${1:8:2} - 1))
  if [ $d -eq 0 ]; then
    m=$((m - 1))
    if [ $m -eq 0 ]; then m=12; y=$((y - 1)); fi
    case $m in
      4|6|9|11) d=30 ;;
      2) d=28
         if [ $((y % 4)) -eq 0 ] && { [ $((y % 100)) -ne 0 ] || [ $((y % 400)) -eq 0 ]; }; then d=29; fi ;;
      *) d=31 ;;
    esac
  fi
  printf '%04d-%02d-%02d' $y $m $d
}

pos=()
used=''
vaultarg=''
all=0
end=0
to=week
due=''
date=''
subs=''
while [ $# -gt 0 ]; do
  case $1 in
    --vault|--to|--due|--date|--sub)
      [ $# -ge 2 ] && [ -n "$2" ] || die 2 "у $1 нет значения"
      case $1 in
        --vault) vaultarg=$2 ;;
        --to) check_text "$2"; to=$2 ;;
        --due) check_date "$2"; due=$2 ;;
        --date) check_date "$2"; date=$2 ;;
        --sub) check_sub "$2"; subs=$subs$2$'\n' ;;
      esac
      used="$used $1"; shift ;;
    --all) all=1; used="$used $1" ;;
    --end) end=1; used="$used $1" ;;
    --*) die 2 "неизвестный флаг $1" ;;
    *) pos+=("$1") ;;
  esac
  shift
done

cmd=${pos[0]}
case $cmd in
  list) allowed=''; want=1 ;;
  show|find) allowed='--all'; want=2 ;;
  add) allowed='--to --end --due --sub'; want=2 ;;
  sub) allowed='--all'; want=3 ;;
  close) allowed='--date'; want=2 ;;
  move) allowed=''; want=3 ;;
  *) die 2 "команды: list, show, find, add, sub, close, move" ;;
esac
[ ${#pos[@]} -eq $want ] || die 2 "$cmd: неверное число аргументов (кавычки?)"
for f in $used; do
  case " --vault $allowed " in *" $f "*) ;; *) die 2 "$cmd не знает $f" ;; esac
done
[ $want -lt 2 ] || check_text "${pos[1]}"
if [ $want -eq 3 ]; then
  case $cmd in sub) check_sub "${pos[2]}" ;; *) check_text "${pos[2]}"; to=${pos[2]} ;; esac
fi

if [ -n "$vaultarg" ]; then
  vault=$(abspath "$vaultarg")
  [ -f "$vault/tasks.md" ] || die 1 "нет $vault/tasks.md"
else
  self=$(abspath "$0")
  vault=''
  # Рядом с кешем плагина лежит чужой демо-tasks.md.
  case $self in */plugins/*) ;; *) vault=$(up "${self%/*}") || vault='' ;; esac
  [ -n "$vault" ] || vault=$(up "$PWD") || die 1 "tasks.md не найден от скрипта и от $PWD, укажи --vault"
fi
file=$vault/tasks.md

# Программа awk - в одинарных кавычках shell, апострофы в ней запрещены.
prog='
function die(code, msg) {
  print "tasks-list: " msg > "/dev/stderr"
  exit code
}
# tolower не годится: BSD awk и mawk не знают кириллицу, а gawk из Git Bash
# в локали C меняет и байты UTF-8. Латиница - в той же таблице.
function lower(s,   i) {
  for (i = 1; i <= nu; i++) gsub(UP[i], LOW[i], s)
  return s
}
# Длина чекбокса "[?]" в начале строки или 0.
function checkbox(s,   p, t) {
  if (substr(s, 1, 1) != "[") return 0
  p = index(s, "]")
  if (p < 3 || (p < length(s) && substr(s, p + 1, 1) != " ")) return 0
  t = substr(s, 2, p - 2)
  gsub(/[\200-\277]/, "", t)
  return length(t) == 1 ? p : 0
}
# Название: строка без маркера, чекбокса и дат.
function title(s,   p) {
  sub(/^[ \t]+/, "", s)
  if (substr(s, 1, 2) == "- ") s = substr(s, 3)
  p = checkbox(s)
  if (p) s = substr(s, p + 1)
  gsub(/(➕|📅|✅)[ \t]*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/, " ", s)
  gsub(/[ \t]+/, " ", s)
  sub(/^ /, "", s)
  sub(/ $/, "", s)
  return s
}
function is_task(i) { return i > fm && substr(L[i], 1, 2) == "- " }
function is_closed(i,   s, p, t) {
  s = substr(L[i], 3)
  p = checkbox(s)
  if (p) return substr(s, 1, p) == "[x]" || substr(s, 1, p) == "[X]"
  t = title(L[i])
  if (length(t) < 5 || substr(t, 1, 2) != "~~" || substr(t, length(t) - 1) != "~~") return 0
  return index(substr(t, 3, length(t) - 4), "~~") == 0
}
# Последняя строка блока: отступы и пустые внутри, хвостовые пустые - нет.
function block_end(i,   j, last) {
  last = i
  for (j = i + 1; j <= n; j++) {
    if (L[j] ~ /^[ \t]*$/) continue
    if (L[j] !~ /^[ \t]/) break
    last = j
  }
  return last
}
# В командах записи отчёт копится: номера строк меняются до конца правки.
function show(i) {
  if (report) shown = shown i ": " L[i] "\n"
  else print i ": " L[i]
}
# Номер задачи по названию: точное равенство главнее вхождения.
function pick(q, mode,   i, t, ne, ns, E, S, M, m, msg) {
  q = title(q)
  if (q == "") die(2, "пустое название задачи")
  for (i = fm + 1; i <= n; i++) {
    if (!is_task(i)) continue
    if (mode == "open" && is_closed(i)) continue
    if (mode == "closed" && !is_closed(i)) continue
    t = title(L[i])
    if ((t "") == (q "")) E[++ne] = i
    else if (index(t, q)) S[++ns] = i
  }
  m = ne ? ne : ns
  for (i = 1; i <= m; i++) M[i] = ne ? E[i] : S[i]
  if (m == 0) return 0
  if (m > 1) {
    msg = "подошли несколько задач:"
    for (i = 1; i <= m; i++) msg = msg "\n" M[i] ": " L[M[i]]
    die(1, msg)
  }
  return M[1]
}
function need(q, mode,   i) {
  i = pick(q, mode)
  if (!i) die(1, "не найдено: " q)
  return i
}
function do_find(q, all,   W, nw, i, j, k, e, hit, found, low) {
  nw = split(lower(q), W, " ")
  for (i = fm + 1; i <= n; i++) {
    if (!is_task(i) || (!all && is_closed(i))) continue
    e = block_end(i)
    for (j = i; j <= e; j++) low[j] = lower(L[j])
    hit = 1
    for (k = 1; k <= nw && hit; k++) {
      hit = 0
      for (j = i; j <= e; j++) if (index(low[j], W[k])) { hit = 1; break }
    }
    if (!hit) continue
    found = 1
    show(i)
    for (j = i + 1; j <= e; j++)
      for (k = 1; k <= nw; k++)
        if (index(low[j], W[k])) { show(j); break }
  }
  if (!found) die(1, "не найдено: " q)
}
function secname(s) {
  sub(/^[ \t]+/, "", s)
  sub(/[ \t]+$/, "", s)
  sub(/:$/, "", s)
  sub(/[ \t]+$/, "", s)
  return lower(s)
}
# Строка раздела с таким названием или 0.
function find_section(name,   i) {
  for (i = fm + 1; i <= n; i++)
    if (substr(L[i], 1, 2) == "# " && (secname(substr(L[i], 3)) "") == (secname(name) "")) return i
  return 0
}
# Заголовок раздела "name" или группы "раздел/группа" (строка "## группа" внутри
# раздела). Раздел с именем целиком главнее: в "# A/B" черта - часть названия.
function section(name,   i, p, h, group, list) {
  i = find_section(name)
  if (i) return i
  p = index(name, "/")
  if (p) h = find_section(substr(name, 1, p - 1))
  if (h) {
    group = substr(name, p + 1)
    for (i = h + 1; i <= n && substr(L[i], 1, 2) != "# "; i++) {
      if (substr(L[i], 1, 3) != "## ") continue
      if ((secname(substr(L[i], 4)) "") == (secname(group) "")) return i
      list = list "\n" L[i]
    }
    die(1, "нет группы \"" group "\" в разделе \"" substr(L[h], 3) "\", есть:" list)
  }
  for (i = fm + 1; i <= n; i++) if (substr(L[i], 1, 2) == "# ") list = list "\n" L[i]
  die(1, "нет раздела \"" name "\", есть:" list)
}
function section_of(i,   j) {
  for (j = i; j > fm; j--) if (substr(L[j], 1, 2) == "# ") return j
  return 0
}
function is_head(i) { return i > fm && (substr(L[i], 1, 2) == "# " || substr(L[i], 1, 3) == "## ") }
# Ближайший заголовок над задачей: раздел или группа.
function area_of(i,   j) {
  for (j = i; j > fm; j--) if (is_head(j)) return j
  return 0
}
# Куда вставлять под заголовок h - раздела (его задачи без группы) или группы:
# в week - перед первой открытой, иначе (и без открытых) - после последней
# задачи, без задач - под заголовок.
function insert_at(h, atend,   i, last, week) {
  week = secname(substr(L[section_of(h)], 3)) == "week"
  for (i = h + 1; i <= n && !is_head(i); i++) {
    if (!is_task(i)) continue
    if (week && !atend && !is_closed(i)) return i
    last = i
  }
  return last ? block_end(last) + 1 : h + 1
}
# Вырезает строки a..b в B и BC, возвращает их число.
function cut(a, b,   i, k) {
  k = b - a + 1
  for (i = a; i <= b; i++) { B[i - a + 1] = L[i]; BC[i - a + 1] = C[i] }
  for (i = b + 1; i <= n; i++) { L[i - k] = L[i]; C[i - k] = C[i] }
  n -= k
  return k
}
function paste(at, k,   i) {
  for (i = n; i >= at; i--) { L[i + k] = L[i]; C[i + k] = C[i] }
  for (i = 1; i <= k; i++) { L[at + i - 1] = B[i]; C[at + i - 1] = BC[i] }
  n += k
}
# Переносит блок задачи i в раздел h, возвращает новый номер её строки.
function relocate(i, h,   k, at) {
  k = cut(i, block_end(i))
  if (h > i) h -= k
  at = insert_at(h, 0)
  paste(at, k)
  return at
}
# Ничего менять не нужно: код 3, файл не переписывается.
function unchanged(i) {
  report = 0
  show(i)
  exit 3
}
# Вынимает из текста маркер с датой, дату кладёт в found.
function take_date(s, mark,   left, right, d) {
  found = ""
  while (match(s, mark "[ \t]*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]")) {
    d = substr(s, RSTART + RLENGTH - 10, 10)
    if (found == "") found = d
    left = substr(s, 1, RSTART - 1)
    right = substr(s, RSTART + RLENGTH)
    sub(/[ \t]+$/, "", left)
    sub(/^[ \t]+/, "", right)
    s = left (left != "" && right != "" ? " " : "") right
  }
  sub(/^[ \t]+/, "", s)
  sub(/[ \t]+$/, "", s)
  return s
}
function do_add(   t, p, created, due, i, j, k, ns, S, s, deep, plain, h, at, dup) {
  t = task
  if (substr(t, 1, 2) == "- ") t = substr(t, 3)
  p = checkbox(t)
  if (p) t = substr(t, p + 1)
  t = take_date(t, "➕")
  created = found == "" ? ENVIRON["TL_TODAY"] : found
  t = take_date(t, "📅")
  due = ENVIRON["TL_DUE"]
  if (found != "") {
    if (due != "") die(2, "срок задан и в тексте, и в --due")
    due = found
  }
  if (title(t) == "") die(2, "пустой текст")
  for (i = fm + 1; i <= n; i++)
    if (is_task(i) && !is_closed(i) && (title(L[i]) "") == (title(t) "")) dup = dup "\n" i ": " L[i]
  if (dup != "") die(1, "такая открытая задача уже есть:" dup)
  B[k = 1] = "- [ ] " t " ➕ " created (due == "" ? "" : " 📅 " due)
  BC[1] = eol
  ns = split(ENVIRON["TL_SUBS"], S, "\n")
  for (j = 1; j < ns; j++) {
    s = S[j]
    deep = substr(s, 1, 1) == "\t"
    if (deep) s = substr(s, 2)
    if (substr(s, 1, 2) == "- ") s = substr(s, 3)
    if (s ~ /^[ \t]*$/) die(2, "пустой подпункт")
    if (deep && !plain) die(1, "подпункт с табом не под чем вложить")
    if (!deep) plain = 1
    B[++k] = (deep ? "\t\t- " : "\t- ") s
    BC[k] = eol
  }
  h = section(ENVIRON["TL_TO"])
  at = insert_at(h, ENVIRON["TL_END"] + 0)
  paste(at, k)
  for (j = at; j < at + k; j++) show(j)
}
function indent(s) {
  match(s, /^[ \t]*/)
  return substr(s, 1, RLENGTH)
}
function content(s) {
  sub(/^[ \t]+- /, "", s)
  sub(/[ \t]+$/, "", s)
  return s
}
# Последняя строка k-го прямого подпункта вместе с вложенными.
function item_end(k,   j) {
  j = k < nd ? D[k + 1] - 1 : last_line
  while (L[j] ~ /^[ \t]*$/) j--
  return j
}
function do_sub(   i, j, k, t, deep, first, ind, p, child, at, found_k, prefix) {
  i = need(task, all ? "any" : "open")
  last_line = block_end(i)
  t = ENVIRON["TL_TEXT"]
  deep = substr(t, 1, 1) == "\t"
  if (deep) t = substr(t, 2)
  if (substr(t, 1, 2) == "- ") t = substr(t, 3)
  sub(/[ \t]+$/, "", t)
  if (t == "") die(2, "пустой подпункт")
  # Прямые подпункты: с табом или с отступом первого из них.
  for (j = i + 1; j <= last_line; j++) {
    if (L[j] !~ /^[ \t]+- /) continue
    ind = indent(L[j])
    if (first == "") first = ind
    if (ind == "\t" || ind == first) D[++nd] = j
  }
  prefix = "\t- "
  if (deep) {
    if (!nd) die(1, "подпункт с табом не под чем вложить")
    p = D[nd]
    for (j = p + 1; j <= last_line; j++) {
      if (L[j] !~ /^[ \t]+- /) continue
      ind = indent(L[j])
      if (length(ind) <= length(indent(L[p]))) continue
      if (child == "") child = ind
      if ((ind == indent(L[p]) "\t" || ind == child) && (content(L[j]) "") == (t "")) unchanged(j)
    }
    at = last_line + 1
    # С отступом соседей; без них - таб сверх отступа родителя.
    prefix = (child == "" ? indent(L[p]) "\t" : child) "- "
  } else {
    for (k = 1; k <= nd; k++) if ((content(L[D[k]]) "") == (t "")) unchanged(D[k])
    at = last_line + 1
    if (index(t, "Статус:") == 1) {
      for (k = 1; k <= nd; k++)
        if (index(content(L[D[k]]), "Статус:") == 1) {
          L[D[k]] = indent(L[D[k]]) "- " t
          show(D[k])
          return
        }
      for (k = 1; k <= nd; k++) if (content(L[D[k]]) ~ /^(Сессия|Задача|Проект)( |:|$)/) found_k = k
      at = found_k ? item_end(found_k) + 1 : i + 1
    } else if (t ~ /^Сессия( |:)/) {
      for (k = 1; k <= nd && content(L[D[k]]) ~ /^Сессия( |:|$)/; k++) found_k = k
      at = found_k ? item_end(found_k) + 1 : i + 1
    }
  }
  B[1] = prefix t
  BC[1] = eol
  paste(at, 1)
  show(at)
}
function do_close(   i, j, s, p, line, was, h, stay, at, before) {
  i = pick(task, "open")
  if (!i) i = need(task, "closed")
  was = is_closed(i)
  line = before = L[i]
  s = substr(line, 3)
  p = checkbox(s)
  if (!p) line = "- [x] " s
  else if (substr(s, 1, p) != "[x]" && substr(s, 1, p) != "[X]") line = "- [x]" substr(s, p + 1)
  if (line !~ /✅[ \t]*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/) {
    sub(/[ \t]+$/, "", line)
    line = line " ✅ " ENVIRON["TL_DATE"]
  }
  L[i] = line
  h = section("week")
  # Закрытую раньше, которая уже в блоке закрытых week, не переставляем.
  # Из группы она уезжает: между ней и заголовком week есть "## ".
  stay = was && section_of(i) == h
  for (j = h + 1; stay && j < i; j++) if (is_head(j) || (is_task(j) && !is_closed(j))) stay = 0
  at = stay ? i : relocate(i, h)
  if (at == i && (line "") == (before "")) unchanged(i)
  show(at)
}
function do_move(   i, h) {
  i = need(task, "open")
  h = section(ENVIRON["TL_TO"])
  if (area_of(i) == h) unchanged(i)
  show(relocate(i, h))
}
# Новый файл в TL_OUT; первой строкой stdout - его размер для проверки.
function save(   i, out, size) {
  out = ENVIRON["TL_OUT"]
  size = length(bom)
  for (i = 1; i <= n; i++) size += length(L[i]) + (i < n || final ? length(C[i]) + 1 : 0)
  print "size " size
  printf "%s", bom > out
  for (i = 1; i <= n; i++)
    if (i < n || final) printf "%s%s\n", L[i], C[i] > out
    else printf "%s", L[i] > out
  if (close(out) != 0) die(1, "не записать " out)
}
BEGIN {
  nu = split("A B C D E F G H I J K L M N O P Q R S T U V W X Y Z А Б В Г Д Е Ё Ж З И Й К Л М Н О П Р С Т У Ф Х Ц Ч Ш Щ Ъ Ы Ь Э Ю Я", UP, " ")
  split("a b c d e f g h i j k l m n o p q r s t u v w x y z а б в г д е ё ж з и й к л м н о п р с т у ф х ц ч ш щ ъ ы ь э ю я", LOW, " ")
}
{
  line = $0
  if (NR == 1 && substr(line, 1, 3) == "\357\273\277") { bom = substr(line, 1, 3); line = substr(line, 4) }
  if (line ~ /\r$/) { C[NR] = "\r"; line = substr(line, 1, length(line) - 1) }
  L[NR] = line
}
END {
  n = NR
  fm = 0
  if (L[1] == "---")
    for (i = 2; i <= n; i++) if (L[i] == "---") { fm = i; break }
  # Новые строки - с переводом строки первой строки файла.
  eol = C[1]
  final = ENVIRON["TL_FINAL"] + 0
  if (!final && n) C[n] = eol
  cmd = ENVIRON["TL_CMD"]
  task = ENVIRON["TL_TASK"]
  all = ENVIRON["TL_ALL"] + 0

  if (cmd == "list") {
    for (i = fm + 1; i <= n; i++)
      if (is_head(i) || (is_task(i) && !is_closed(i))) show(i)
  } else if (cmd == "show") {
    i = need(task, all ? "any" : "open")
    e = block_end(i)
    for (; i <= e; i++) show(i)
  } else if (cmd == "find") {
    do_find(task, all)
  } else {
    # Отчёт о правке идёт после строки с размером: копится и печатается в конце.
    report = 1
    if (cmd == "add") do_add()
    else if (cmd == "sub") do_sub()
    else if (cmd == "close") do_close()
    else do_move()
    save()
    printf "%s", shown
  }
}
'

# Файл - через stdin: путь с "=" awk принял бы за присваивание.
# BINMODE: awk из Git Bash иначе съедает CR.
run_awk() {
  TL_CMD=$cmd TL_TASK=${pos[1]} TL_TEXT=${pos[2]} TL_ALL=$all TL_TO=$to TL_END=$end \
  TL_DUE=$due TL_SUBS=$subs TL_TODAY=$today TL_DATE=$date TL_FINAL=$final TL_OUT=$tmp \
    awk -v BINMODE=3 "$prog" < "$file"
}

case $cmd in
  list|show|find) run_awk; exit ;;
esac

now=${TASKS_LIST_NOW:-$(date '+%Y-%m-%d %H:%M')}
today=${now%% *}
# До 06:00 идёт ещё вчерашний день.
if [ -z "$date" ]; then
  hour=${now#* }
  if [ $((10#${hour%%:*})) -lt 6 ]; then date=$(prev_day "$today"); else date=$today; fi
fi

# Симлинк раскрываем: заменять надо цель, атомарно и из её же каталога.
real=$file
while [ -L "$real" ]; do
  link=$(readlink "$real")
  case $link in /*|?:/*) real=$link ;; *) real=${real%/*}/$link ;; esac
done

# Замок - рядом с целью: общий tasks.md двух вольтов пишут по очереди.
lock=${real%/*}/.tasks.md.lock
start=$SECONDS
until take "$lock"; do
  # Старый замок снимает только взявший второй, .break, и возраст проверяет уже
  # под ним: иначе двое снимут и свежий замок соседа.
  if old "$lock"; then
    if take "$lock.break"; then
      if old "$lock"; then drop "$lock"; fi
      drop "$lock.break"
    elif old "$lock.break"; then
      drop "$lock.break"
    fi
  fi
  [ $((SECONDS - start)) -le 5 ] || die 1 "tasks.md занят: $lock"
  sleep 0.1
done
tmp=''
trap '[ -z "$tmp" ] || rm -f "$tmp"; rm -f "$lock"' EXIT
trap 'exit 1' HUP INT TERM
# Имя случайное: по заранее известному подсунули бы симлинк на чужой файл.
tmp=$(mktemp "${real%/*}/.tasks.md.tmp.XXXXXX") || die 1 "не создать временный файл рядом с $real"

for attempt in 1 2 3; do
  seen=$(cksum < "$real") || die 1 "не прочитать $file"
  final=1
  [ -z "$(tail -c 1 "$real")" ] || final=0
  cp -p "$real" "$tmp" || die 1 "не записать $tmp"
  report=$(run_awk)
  rc=$?
  if [ $rc -eq 3 ]; then printf '%s\n%s\n' "$report" "$file"; exit 0; fi
  [ $rc -eq 0 ] || exit $rc
  size=${report%%$'\n'*}
  report=${report#*$'\n'}
  [ "${size#size }" -eq $(($(wc -c < "$tmp"))) ] || die 1 "временный файл записан не целиком: $tmp"
  sum=$(cksum < "$real") || die 1 "не прочитать $file"
  [ "$sum" = "$seen" ] || continue
  mv -f "$tmp" "$real" || die 1 "не записать $file"
  if [ -f "$vault/.claude/gen-tasks-json.cjs" ] && command -v node >/dev/null 2>&1; then
    node "$vault/.claude/gen-tasks-json.cjs" >/dev/null 2>&1
  fi
  printf '%s\n%s\n' "$report" "$file"
  exit 0
done
die 1 "tasks.md меняется во время записи, повтори команду"
