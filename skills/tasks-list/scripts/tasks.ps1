# tasks-list: чтение и правка tasks.md. Парная реализация - tasks.sh,
# вывод обеих совпадает. Потолок: Windows PowerShell 5.1.
# Операторы -eq/-match регистр не различают: только -cmatch и Ordinal.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$ordinal = [StringComparison]::Ordinal

function Fail([int]$code, [string]$msg) {
  $e = New-Object System.Exception $msg
  $e.Data['code'] = $code
  throw $e
}
function Out([string]$s) { [Console]::Out.Write("$s`n") }
function Test-Start([string]$s, [string]$prefix) { return $s.StartsWith($prefix, $ordinal) }
function Test-Has([string]$s, [string]$part) { return $s.IndexOf($part, $ordinal) -ge 0 }
function Test-Same([string]$a, [string]$b) { return [string]::Equals($a, $b, $ordinal) }

function Test-Text([string]$t) {
  if ($t -cmatch "[`r`n]") { Fail 2 'в тексте перевод строки' }
  if ($t.Trim().Length -eq 0) { Fail 2 'пустой текст' }
}

# Ведущий таб - уровнем глубже, больше одного не бывает.
function Test-Sub([string]$t) {
  Test-Text $t
  if (Test-Start $t "`t`t") { Fail 2 'подпункт глубже одного таба' }
}

function Get-FullPath([string]$p) {
  return [IO.Path]::GetFullPath([IO.Path]::Combine((Get-Location).ProviderPath, $p))
}

# Ближайший каталог с tasks.md от $d вверх.
function Find-Up([string]$d) {
  while ($d) {
    if ([IO.File]::Exists([IO.Path]::Combine($d, 'tasks.md'))) { return $d }
    $d = [IO.Path]::GetDirectoryName($d)
  }
  return $null
}

# Длина чекбокса "[?]" в начале строки или 0.
function Get-Checkbox([string]$s) {
  if ($s -cmatch '^\[(?:[^\]]|[\uD800-\uDBFF][\uDC00-\uDFFF])\](?= |$)') { return $matches[0].Length }
  return 0
}

# Название: строка без маркера, чекбокса и дат.
function Get-Title([string]$s) {
  $s = $s.TrimStart([char[]]" `t")
  if (Test-Start $s '- ') { $s = $s.Substring(2) }
  $p = Get-Checkbox $s
  if ($p) { $s = $s.Substring($p) }
  $s = $s -creplace '(?:➕|📅|✅)[ \t]*[0-9]{4}-[0-9]{2}-[0-9]{2}', ' '
  return ($s -creplace '[ \t]+', ' ').Trim([char]' ')
}

function Test-Task([int]$i) { return $i -ge $script:fm -and (Test-Start $L[$i] '- ') }

function Test-Closed([int]$i) {
  $s = $L[$i].Substring(2)
  $p = Get-Checkbox $s
  if ($p) { $box = $s.Substring(0, $p); return (Test-Same $box '[x]') -or (Test-Same $box '[X]') }
  $t = Get-Title $L[$i]
  if ($t.Length -lt 5 -or -not (Test-Start $t '~~') -or -not $t.EndsWith('~~', $ordinal)) { return $false }
  return -not (Test-Has $t.Substring(2, $t.Length - 4) '~~')
}

# Последняя строка блока: отступы и пустые внутри, хвостовые пустые - нет.
function Get-BlockEnd([int]$i) {
  $last = $i
  for ($j = $i + 1; $j -lt $L.Count; $j++) {
    if ($L[$j] -cmatch '^[ \t]*$') { continue }
    if ($L[$j] -cnotmatch '^[ \t]') { break }
    $last = $j
  }
  return $last
}

# В командах записи отчёт копится: номера строк меняются до конца правки.
$script:report = $null
function Show([int]$i) {
  $line = '{0}: {1}' -f ($i + 1), $L[$i]
  if ($null -ne $script:report) { $script:report.Add($line) } else { Out $line }
}
# Ничего менять не нужно: файл не переписывается.
function Keep([int]$i) { $script:changed = $false; Show $i }

# Индекс задачи по названию (точное равенство главнее вхождения) или -1.
function Select-Task([string]$q, [string]$mode) {
  $q = Get-Title $q
  if (-not $q) { Fail 2 'пустое название задачи' }
  $exact = @(); $part = @()
  for ($i = $script:fm; $i -lt $L.Count; $i++) {
    if (-not (Test-Task $i)) { continue }
    if ($mode -ne 'any') {
      $closed = Test-Closed $i
      if (($mode -eq 'open' -and $closed) -or ($mode -eq 'closed' -and -not $closed)) { continue }
    }
    $t = Get-Title $L[$i]
    if (Test-Same $t $q) { $exact += $i } elseif (Test-Has $t $q) { $part += $i }
  }
  $found = if ($exact.Count) { $exact } else { $part }
  if (-not $found.Count) { return -1 }
  if ($found.Count -gt 1) {
    $msg = 'подошли несколько задач:'
    foreach ($i in $found) { $msg += "`n" + ('{0}: {1}' -f ($i + 1), $L[$i]) }
    Fail 1 $msg
  }
  return @($found)[0]
}

function Get-Task([string]$q, [string]$mode) {
  $i = Select-Task $q $mode
  if ($i -lt 0) { Fail 1 "не найдено: $q" }
  return $i
}

function Find-Tasks([string]$q, [bool]$all) {
  $words = $q.ToLowerInvariant().Split([char[]]" `t", [StringSplitOptions]::RemoveEmptyEntries)
  $found = $false
  for ($i = $script:fm; $i -lt $L.Count; $i++) {
    if (-not (Test-Task $i) -or (-not $all -and (Test-Closed $i))) { continue }
    $end = Get-BlockEnd $i
    $low = @{}
    for ($j = $i; $j -le $end; $j++) { $low[$j] = $L[$j].ToLowerInvariant() }
    $hit = $true
    foreach ($w in $words) {
      $hit = $false
      for ($j = $i; $j -le $end; $j++) { if (Test-Has $low[$j] $w) { $hit = $true; break } }
      if (-not $hit) { break }
    }
    if (-not $hit) { continue }
    $found = $true
    Show $i
    for ($j = $i + 1; $j -le $end; $j++) {
      foreach ($w in $words) { if (Test-Has $low[$j] $w) { Show $j; break } }
    }
  }
  if (-not $found) { Fail 1 "не найдено: $q" }
}

function Get-SectionName([string]$s) {
  $s = $s.Trim([char[]]" `t")
  if ($s.EndsWith(':', $ordinal)) { $s = $s.Substring(0, $s.Length - 1) }
  return $s.TrimEnd([char[]]" `t").ToLowerInvariant()
}

# Индекс строки раздела с таким названием или -1.
function Find-Section([string]$name) {
  for ($i = $script:fm; $i -lt $L.Count; $i++) {
    if ((Test-Start $L[$i] '# ') -and (Test-Same (Get-SectionName $L[$i].Substring(2)) (Get-SectionName $name))) { return $i }
  }
  return -1
}

# Заголовок раздела "name" или группы "раздел/группа" (строка "## группа" внутри
# раздела). Раздел с именем целиком главнее: в "# A/B" черта - часть названия.
function Get-Section([string]$name) {
  $i = Find-Section $name
  if ($i -ge 0) { return $i }
  $list = ''
  $p = $name.IndexOf([char]'/')
  $h = if ($p -ge 0) { Find-Section $name.Substring(0, $p) } else { -1 }
  if ($h -ge 0) {
    $group = $name.Substring($p + 1)
    for ($i = $h + 1; $i -lt $L.Count -and -not (Test-Start $L[$i] '# '); $i++) {
      if (-not (Test-Start $L[$i] '## ')) { continue }
      if (Test-Same (Get-SectionName $L[$i].Substring(3)) (Get-SectionName $group)) { return $i }
      $list += "`n" + $L[$i]
    }
    Fail 1 "нет группы `"$group`" в разделе `"$($L[$h].Substring(2))`", есть:$list"
  }
  for ($i = $script:fm; $i -lt $L.Count; $i++) { if (Test-Start $L[$i] '# ') { $list += "`n" + $L[$i] } }
  Fail 1 "нет раздела `"$name`", есть:$list"
}

function Get-SectionOf([int]$i) {
  for ($j = $i; $j -ge $script:fm; $j--) { if (Test-Start $L[$j] '# ') { return $j } }
  return -1
}

function Test-Head([int]$i) { return $i -ge $script:fm -and ((Test-Start $L[$i] '# ') -or (Test-Start $L[$i] '## ')) }

# Ближайший заголовок над задачей: раздел или группа.
function Get-AreaOf([int]$i) {
  for ($j = $i; $j -ge $script:fm; $j--) { if (Test-Head $j) { return $j } }
  return -1
}

# Куда вставлять под заголовок $h - раздела (его задачи без группы) или группы:
# в week - перед первой открытой, иначе (и без открытых) - после последней
# задачи, без задач - под заголовок.
function Get-InsertAt([int]$h, [bool]$atEnd) {
  $week = Test-Same (Get-SectionName $L[(Get-SectionOf $h)].Substring(2)) 'week'
  $last = -1
  for ($i = $h + 1; $i -lt $L.Count -and -not (Test-Head $i); $i++) {
    if (-not (Test-Task $i)) { continue }
    if ($week -and -not $atEnd -and -not (Test-Closed $i)) { return $i }
    $last = $i
  }
  if ($last -ge 0) { return (Get-BlockEnd $last) + 1 }
  return $h + 1
}

# Переносит блок задачи $i в раздел $h, возвращает новый индекс её строки.
function Move-Block([int]$i, [int]$h) {
  $k = (Get-BlockEnd $i) - $i + 1
  $block = $L.GetRange($i, $k); $ends = $C.GetRange($i, $k)
  $L.RemoveRange($i, $k); $C.RemoveRange($i, $k)
  if ($h -gt $i) { $h -= $k }
  $at = Get-InsertAt $h $false
  $L.InsertRange($at, $block); $C.InsertRange($at, $ends)
  return $at
}

# Вынимает из текста маркер с датой: возвращает остаток и дату.
function Split-Date([string]$s, [string]$mark) {
  $re = [regex]($mark + '[ \t]*([0-9]{4}-[0-9]{2}-[0-9]{2})')
  $found = ''
  while (($m = $re.Match($s)).Success) {
    if (-not $found) { $found = $m.Groups[1].Value }
    $left = $s.Substring(0, $m.Index).TrimEnd([char[]]" `t")
    $right = $s.Substring($m.Index + $m.Length).TrimStart([char[]]" `t")
    $s = if ($left -and $right) { "$left $right" } else { "$left$right" }
  }
  return @($s.Trim([char[]]" `t"), $found)
}

function Add-Task([string]$text, [string[]]$subs, [string]$to, [bool]$atEnd, [string]$due, [string]$today) {
  $t = $text
  if (Test-Start $t '- ') { $t = $t.Substring(2) }
  $p = Get-Checkbox $t
  if ($p) { $t = $t.Substring($p) }
  $t, $created = Split-Date $t '➕'
  if (-not $created) { $created = $today }
  $t, $inText = Split-Date $t '📅'
  if ($inText) {
    if ($due) { Fail 2 'срок задан и в тексте, и в --due' }
    $due = $inText
  }
  $title = Get-Title $t
  if (-not $title) { Fail 2 'пустой текст' }
  $dup = ''
  for ($i = $script:fm; $i -lt $L.Count; $i++) {
    if ((Test-Task $i) -and -not (Test-Closed $i) -and (Test-Same (Get-Title $L[$i]) $title)) {
      $dup += "`n" + ('{0}: {1}' -f ($i + 1), $L[$i])
    }
  }
  if ($dup) { Fail 1 "такая открытая задача уже есть:$dup" }
  $line = "- [ ] $t ➕ $created"
  if ($due) { $line += " 📅 $due" }
  $block = New-Object System.Collections.Generic.List[string]
  $block.Add($line)
  $plain = $false
  foreach ($s in $subs) {
    $deep = Test-Start $s "`t"
    if ($deep) { $s = $s.Substring(1) }
    if (Test-Start $s '- ') { $s = $s.Substring(2) }
    if ($s -cmatch '^[ \t]*$') { Fail 2 'пустой подпункт' }
    if ($deep -and -not $plain) { Fail 1 'подпункт с табом не под чем вложить' }
    if (-not $deep) { $plain = $true }
    $prefix = if ($deep) { "`t`t- " } else { "`t- " }
    $block.Add($prefix + $s)
  }
  $at = Get-InsertAt (Get-Section $to) $atEnd
  for ($k = 0; $k -lt $block.Count; $k++) {
    $L.Insert($at + $k, $block[$k]); $C.Insert($at + $k, $script:eol)
  }
  for ($k = 0; $k -lt $block.Count; $k++) { Show ($at + $k) }
}

function Get-Indent([string]$s) { return [regex]::Match($s, '^[ \t]*').Value }
function Get-SubText([string]$s) { return ($s -creplace '^[ \t]+- ', '').TrimEnd([char[]]" `t") }
# Последняя строка $k-го прямого подпункта вместе с вложенными.
function Get-ItemEnd([int[]]$direct, [int]$k, [int]$end) {
  $j = if ($k -lt $direct.Count - 1) { $direct[$k + 1] - 1 } else { $end }
  while ($L[$j] -cmatch '^[ \t]*$') { $j-- }
  return $j
}

function Add-Sub([string]$task, [string]$text, [bool]$all) {
  $i = Get-Task $task $(if ($all) { 'any' } else { 'open' })
  $end = Get-BlockEnd $i
  $deep = Test-Start $text "`t"
  if ($deep) { $text = $text.Substring(1) }
  if (Test-Start $text '- ') { $text = $text.Substring(2) }
  $text = $text.TrimEnd([char[]]" `t")
  if (-not $text) { Fail 2 'пустой подпункт' }
  # Прямые подпункты: с табом или с отступом первого из них.
  $first = $null
  $direct = @()
  for ($j = $i + 1; $j -le $end; $j++) {
    if ($L[$j] -cnotmatch '^[ \t]+- ') { continue }
    $ind = Get-Indent $L[$j]
    if ($null -eq $first) { $first = $ind }
    if ((Test-Same $ind "`t") -or (Test-Same $ind $first)) { $direct += $j }
  }
  $at = $end + 1
  $prefix = "`t- "
  if ($deep) {
    if (-not $direct.Count) { Fail 1 'подпункт с табом не под чем вложить' }
    $p = $direct[$direct.Count - 1]
    $parent = Get-Indent $L[$p]
    $child = $null
    for ($j = $p + 1; $j -le $end; $j++) {
      if ($L[$j] -cnotmatch '^[ \t]+- ') { continue }
      $ind = Get-Indent $L[$j]
      if ($ind.Length -le $parent.Length) { continue }
      if ($null -eq $child) { $child = $ind }
      if (((Test-Same $ind "$parent`t") -or (Test-Same $ind $child)) -and (Test-Same (Get-SubText $L[$j]) $text)) {
        Keep $j; return
      }
    }
    # С отступом соседей; без них - таб сверх отступа родителя.
    $prefix = if ($null -eq $child) { "$parent`t- " } else { "$child- " }
  } else {
    foreach ($j in $direct) { if (Test-Same (Get-SubText $L[$j]) $text) { Keep $j; return } }
    $after = -1
    if (Test-Start $text 'Статус:') {
      foreach ($j in $direct) {
        if (Test-Start (Get-SubText $L[$j]) 'Статус:') { $L[$j] = (Get-Indent $L[$j]) + "- $text"; Show $j; return }
      }
      for ($k = 0; $k -lt $direct.Count; $k++) {
        if ((Get-SubText $L[$direct[$k]]) -cmatch '^(Сессия|Задача|Проект)( |:|$)') { $after = $k }
      }
      $at = if ($after -ge 0) { (Get-ItemEnd $direct $after $end) + 1 } else { $i + 1 }
    } elseif ($text -cmatch '^Сессия( |:)') {
      for ($k = 0; $k -lt $direct.Count -and (Get-SubText $L[$direct[$k]]) -cmatch '^Сессия( |:|$)'; $k++) { $after = $k }
      $at = if ($after -ge 0) { (Get-ItemEnd $direct $after $end) + 1 } else { $i + 1 }
    }
  }
  $L.Insert($at, $prefix + $text); $C.Insert($at, $script:eol)
  Show $at
}

function Close-Task([string]$task, [string]$date) {
  $i = Select-Task $task 'open'
  if ($i -lt 0) { $i = Get-Task $task 'closed' }
  $was = Test-Closed $i
  $before = $L[$i]
  $line = $before
  $s = $line.Substring(2)
  $p = Get-Checkbox $s
  if (-not $p) { $line = "- [x] $s" }
  else {
    $box = $s.Substring(0, $p)
    if (-not ((Test-Same $box '[x]') -or (Test-Same $box '[X]'))) { $line = '- [x]' + $s.Substring($p) }
  }
  if ($line -cnotmatch '✅[ \t]*[0-9]{4}-[0-9]{2}-[0-9]{2}') {
    $line = $line.TrimEnd([char[]]" `t") + " ✅ $date"
  }
  $L[$i] = $line
  $h = Get-Section 'week'
  # Закрытую раньше, которая уже в блоке закрытых week, не переставляем.
  # Из группы она уезжает: между ней и заголовком week есть "## ".
  $stay = $was -and (Get-SectionOf $i) -eq $h
  for ($j = $h + 1; $stay -and $j -lt $i; $j++) {
    if ((Test-Head $j) -or ((Test-Task $j) -and -not (Test-Closed $j))) { $stay = $false }
  }
  $at = if ($stay) { $i } else { Move-Block $i $h }
  if ($at -eq $i -and (Test-Same $line $before)) { Keep $i; return }
  Show $at
}

function Move-Task([string]$task, [string]$section) {
  $i = Get-Task $task 'open'
  $h = Get-Section $section
  if ((Get-AreaOf $i) -eq $h) { Keep $i; return }
  Show (Move-Block $i $h)
}

function Get-NewBytes {
  $sb = New-Object System.Text.StringBuilder
  if ($script:bom) { [void]$sb.Append([char]0xFEFF) }
  for ($i = 0; $i -lt $L.Count; $i++) {
    [void]$sb.Append($L[$i])
    if ($i -lt $L.Count - 1 -or $script:final) { [void]$sb.Append($C[$i]).Append("`n") }
  }
  return , (New-Object System.Text.UTF8Encoding $false).GetBytes($sb.ToString())
}

# Замок брошен: не менялся дольше минуты.
function Test-Old([string]$path) {
  return ([IO.Directory]::Exists($path) -or [IO.File]::Exists($path)) -and
    ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($path)).TotalSeconds -gt 60
}
function Remove-Lock([string]$path) {
  if ([IO.Directory]::Exists($path)) { [IO.Directory]::Delete($path) } else { [IO.File]::Delete($path) }
}
function New-Lock([string]$path) {
  return [IO.FileStream]::new($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write,
    [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
}

# Замок - файл того же имени, что в tasks.sh (старый tasks.sh делал каталог): всё
# создаётся атомарно и исключает друг друга. DeleteOnClose убирает и при аварии.
function Get-Lock([string]$lock) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    try { return New-Lock $lock } catch { }
    # Старый замок снимает только взявший второй, .break, и возраст проверяет уже
    # под ним: иначе двое снимут и свежий замок соседа.
    try {
      if (Test-Old $lock) {
        $guard = $null
        try { $guard = New-Lock "$lock.break" } catch { if (Test-Old "$lock.break") { Remove-Lock "$lock.break" } }
        if ($guard) { try { if (Test-Old $lock) { Remove-Lock $lock } } finally { $guard.Dispose() } }
      }
    } catch { }
    if ($watch.Elapsed.TotalSeconds -ge 5) { Fail 1 "tasks.md занят: $lock" }
    Start-Sleep -Milliseconds 100
  }
}

# Строки без перевода; $C - их CR ("`r" или пусто), 0-я строка без BOM.
function Read-Tasks([byte[]]$bytes) {
  $script:bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  $skip = if ($script:bom) { 3 } else { 0 }
  $utf8 = New-Object System.Text.UTF8Encoding $false, $true
  try { $text = $utf8.GetString($bytes, $skip, $bytes.Length - $skip) } catch { Fail 1 'tasks.md не в UTF-8' }
  $script:final = $text.EndsWith("`n", $ordinal)
  $parts = $text.Split([char]10)
  $count = if ($script:final -or $text.Length -eq 0) { $parts.Length - 1 } else { $parts.Length }
  $script:L = New-Object System.Collections.Generic.List[string]
  $script:C = New-Object System.Collections.Generic.List[string]
  for ($i = 0; $i -lt $count; $i++) {
    $line = $parts[$i]
    if ($line.EndsWith("`r", $ordinal)) { $script:C.Add("`r"); $script:L.Add($line.Substring(0, $line.Length - 1)) }
    else { $script:C.Add(''); $script:L.Add($line) }
  }
  # Новые строки - с переводом строки первой строки файла.
  $script:eol = if ($count) { $script:C[0] } else { '' }
  if (-not $script:final -and $count) { $script:C[$count - 1] = $script:eol }
  $script:fm = 0
  if ($count -and (Test-Same $L[0] '---')) {
    for ($i = 1; $i -lt $count; $i++) { if (Test-Same $L[$i] '---') { $script:fm = $i + 1; break } }
  }
}

function Invoke-Tasks([string[]]$argv) {
  $pos = @(); $used = @(); $subs = @(); $all = $false; $atEnd = $false
  $value = @{ '--vault' = ''; '--to' = 'week'; '--due' = ''; '--date' = '' }
  for ($i = 0; $i -lt $argv.Count; $i++) {
    $a = $argv[$i]
    if (-not (Test-Start $a '--')) { Test-Text $a; $pos += $a; continue }
    $used += $a
    if (Test-Same $a '--all') { $all = $true; continue }
    if (Test-Same $a '--end') { $atEnd = $true; continue }
    if (@('--vault', '--to', '--due', '--date', '--sub') -cnotcontains $a) { Fail 2 "неизвестный флаг $a" }
    if ($i + 1 -ge $argv.Count -or -not $argv[$i + 1]) { Fail 2 "у $a нет значения" }
    $v = $argv[++$i]
    if (Test-Same $a '--to') { Test-Text $v }
    if (($a -ceq '--due' -or $a -ceq '--date') -and $v -cnotmatch '^[0-9]{4}-[0-9]{2}-[0-9]{2}\z') {
      Fail 2 "дата не YYYY-MM-DD: $v"
    }
    if (Test-Same $a '--sub') { Test-Sub $v; $subs += $v } else { $value[$a] = $v }
  }

  $cmd = if ($pos.Count) { $pos[0] } else { '' }
  switch -CaseSensitive ($cmd) {
    'list' { $allowed = @(); $want = 1 }
    'show' { $allowed = @('--all'); $want = 2 }
    'find' { $allowed = @('--all'); $want = 2 }
    'add' { $allowed = @('--to', '--end', '--due', '--sub'); $want = 2 }
    'sub' { $allowed = @('--all'); $want = 3 }
    'close' { $allowed = @('--date'); $want = 2 }
    'move' { $allowed = @(); $want = 3 }
    default { Fail 2 'команды: list, show, find, add, sub, close, move' }
  }
  if ($pos.Count -ne $want) { Fail 2 "${cmd}: неверное число аргументов (кавычки?)" }
  foreach ($f in $used) { if ($f -cne '--vault' -and $allowed -cnotcontains $f) { Fail 2 "$cmd не знает $f" } }
  if ($want -eq 3 -and $cmd -ceq 'sub') { Test-Sub $pos[2] }
  $vaultArg = $value['--vault']

  if ($vaultArg) {
    $vault = Get-FullPath $vaultArg
    if (-not [IO.File]::Exists([IO.Path]::Combine($vault, 'tasks.md'))) { Fail 1 "нет tasks.md в $vault" }
  } else {
    $self = $PSCommandPath
    $vault = $null
    # Рядом с кешем плагина лежит чужой демо-tasks.md.
    if (-not (Test-Has $self.Replace('\', '/') '/plugins/')) { $vault = Find-Up ([IO.Path]::GetDirectoryName($self)) }
    $cwd = (Get-Location).ProviderPath
    if (-not $vault) { $vault = Find-Up $cwd }
    if (-not $vault) { Fail 1 "tasks.md не найден от скрипта и от $cwd, укажи --vault" }
  }
  $file = [IO.Path]::Combine($vault, 'tasks.md')

  if (@('list', 'show', 'find') -ccontains $cmd) {
    Read-Tasks ([IO.File]::ReadAllBytes($file))
    switch -CaseSensitive ($cmd) {
      'list' {
        for ($i = $script:fm; $i -lt $L.Count; $i++) {
          if ((Test-Head $i) -or ((Test-Task $i) -and -not (Test-Closed $i))) { Show $i }
        }
      }
      'show' {
        $i = Get-Task $pos[1] $(if ($all) { 'any' } else { 'open' })
        $end = Get-BlockEnd $i
        for (; $i -le $end; $i++) { Show $i }
      }
      'find' { Find-Tasks $pos[1] $all }
    }
    return
  }

  $inv = [Globalization.CultureInfo]::InvariantCulture
  $now = $env:TASKS_LIST_NOW
  if (-not $now) { $now = (Get-Date).ToString('yyyy-MM-dd HH:mm', $inv) }
  $today = $now.Substring(0, 10)
  $date = $value['--date']
  if (-not $date) {
    $clock = [DateTime]::ParseExact($now, 'yyyy-MM-dd HH:mm', $inv)
    # До 06:00 идёт ещё вчерашний день.
    if ($clock.Hour -lt 6) { $clock = $clock.AddDays(-1) }
    $date = $clock.ToString('yyyy-MM-dd', $inv)
  }

  # Симлинк раскрываем: заменять надо цель, атомарно и из её же каталога.
  $real = $file
  while (($item = Get-Item -LiteralPath $real -Force).LinkType -ceq 'SymbolicLink') {
    $real = [IO.Path]::GetFullPath([IO.Path]::Combine([IO.Path]::GetDirectoryName($real), [string]@($item.Target)[0]))
  }
  # Имя случайное: по заранее известному подсунули бы симлинк на чужой файл.
  $tmp = [IO.Path]::Combine([IO.Path]::GetDirectoryName($real), ".tasks.md.tmp.$([Guid]::NewGuid().ToString('N'))")
  # Замок - рядом с целью: общий tasks.md двух вольтов пишут по очереди.
  $held = Get-Lock ([IO.Path]::Combine([IO.Path]::GetDirectoryName($real), '.tasks.md.lock'))
  try {
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      $seen = [IO.File]::ReadAllBytes($real)
      Read-Tasks $seen
      $script:report = New-Object System.Collections.Generic.List[string]
      $script:changed = $true
      switch -CaseSensitive ($cmd) {
        'add' { Add-Task $pos[1] $subs $value['--to'] $atEnd $value['--due'] $today }
        'sub' { Add-Sub $pos[1] $pos[2] $all }
        'close' { Close-Task $pos[1] $date }
        'move' { Move-Task $pos[1] $pos[2] }
      }
      if ($script:changed) {
        $new = Get-NewBytes
        [IO.File]::WriteAllBytes($tmp, $new)
        $current = [IO.File]::ReadAllBytes($real)
        if (-not (Test-Same ([Convert]::ToBase64String($seen)) ([Convert]::ToBase64String($current)))) { continue }
        try {
          [IO.File]::Replace($tmp, $real, [NullString]::Value)
        } catch {
          # Файл держит редактор или антивирус.
          if ($attempt -eq 3) { Fail 1 "не записать ${file}: $($_.Exception.Message)" }
          Start-Sleep -Milliseconds 200
          continue
        }
        $gen = [IO.Path]::Combine($vault, '.claude', 'gen-tasks-json.cjs')
        if ([IO.File]::Exists($gen) -and (Get-Command node -ErrorAction SilentlyContinue)) {
          try { & node $gen *> $null } catch { }
        }
      }
      foreach ($line in $script:report) { Out $line }
      Out $file
      return
    }
    Fail 1 'tasks.md меняется во время записи, повтори команду'
  } finally {
    if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
    $held.Dispose()
  }
}

# shortcut: powershell -File сам разбирает аргументы с ведущим тире ('-' роняет
# его до запуска, '—x' приходит как '-x'); понадобится - брать
# [Environment]::GetCommandLineArgs().
try {
  Invoke-Tasks $args
} catch {
  $code = $_.Exception.Data['code']
  if ($null -eq $code) { $code = 1 }
  [Console]::Error.Write("tasks-list: $($_.Exception.Message)`n")
  exit $code
}
exit 0
