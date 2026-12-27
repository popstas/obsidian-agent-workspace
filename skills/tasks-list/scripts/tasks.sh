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

check_text() {
  case $1 in *$'\n'*|*$'\r'*) die 2 "в тексте перевод строки" ;; esac
  case $1 in *[![:space:]]*) ;; *) die 2 "пустой текст" ;; esac
}

pos=()
used=''
vaultarg=''
all=0
while [ $# -gt 0 ]; do
  case $1 in
    --vault)
      [ $# -ge 2 ] && [ -n "$2" ] || die 2 "у $1 нет значения"
      vaultarg=$2
      used="$used $1"; shift ;;
    --all) all=1; used="$used $1" ;;
    --*) die 2 "неизвестный флаг $1" ;;
    *) check_text "$1"; pos+=("$1") ;;
  esac
  shift
done

cmd=${pos[0]}
case $cmd in
  list) allowed=''; want=1 ;;
  show|find) allowed='--all'; want=2 ;;
  *) die 2 "команды: list, show, find, add, sub, close, move" ;;
esac
[ ${#pos[@]} -eq $want ] || die 2 "$cmd: неверное число аргументов (кавычки?)"
for f in $used; do
  case " --vault $allowed " in *" $f "*) ;; *) die 2 "$cmd не знает $f" ;; esac
done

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
function show(i) { print i ": " L[i] }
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
  cmd = ENVIRON["TL_CMD"]
  task = ENVIRON["TL_TASK"]
  all = ENVIRON["TL_ALL"] + 0

  if (cmd == "list") {
    for (i = fm + 1; i <= n; i++)
      if (substr(L[i], 1, 2) == "# " || (is_task(i) && !is_closed(i))) show(i)
  } else if (cmd == "show") {
    i = need(task, all ? "any" : "open")
    e = block_end(i)
    for (; i <= e; i++) show(i)
  } else if (cmd == "find") {
    do_find(task, all)
  }
}
'

# Файл - через stdin: путь с "=" awk принял бы за присваивание.
# BINMODE: awk из Git Bash иначе съедает CR.
TL_CMD=$cmd TL_TASK=${pos[1]} TL_ALL=$all \
  awk -v BINMODE=3 "$prog" < "$file"
