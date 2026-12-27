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

function Show([int]$i) { Out ('{0}: {1}' -f ($i + 1), $L[$i]) }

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
  $script:fm = 0
  if ($count -and (Test-Same $L[0] '---')) {
    for ($i = 1; $i -lt $count; $i++) { if (Test-Same $L[$i] '---') { $script:fm = $i + 1; break } }
  }
}

function Invoke-Tasks([string[]]$argv) {
  $pos = @(); $used = @(); $vaultArg = ''; $all = $false
  for ($i = 0; $i -lt $argv.Count; $i++) {
    $a = $argv[$i]
    if (-not (Test-Start $a '--')) { Test-Text $a; $pos += $a; continue }
    $used += $a
    if (Test-Same $a '--all') { $all = $true; continue }
    if (-not (Test-Same $a '--vault')) { Fail 2 "неизвестный флаг $a" }
    if ($i + 1 -ge $argv.Count -or -not $argv[$i + 1]) { Fail 2 "у $a нет значения" }
    $vaultArg = $argv[++$i]
  }

  $cmd = if ($pos.Count) { $pos[0] } else { '' }
  switch -CaseSensitive ($cmd) {
    'list' { $allowed = @(); $want = 1 }
    { $_ -ceq 'show' -or $_ -ceq 'find' } { $allowed = @('--all'); $want = 2 }
    default { Fail 2 'команды: list, show, find, add, sub, close, move' }
  }
  if ($pos.Count -ne $want) { Fail 2 "${cmd}: неверное число аргументов (кавычки?)" }
  foreach ($f in $used) { if ($f -cne '--vault' -and $allowed -cnotcontains $f) { Fail 2 "$cmd не знает $f" } }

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

  Read-Tasks ([IO.File]::ReadAllBytes($file))
  switch -CaseSensitive ($cmd) {
    'list' {
      for ($i = $script:fm; $i -lt $L.Count; $i++) {
        if ((Test-Start $L[$i] '# ') -or ((Test-Task $i) -and -not (Test-Closed $i))) { Show $i }
      }
    }
    'show' {
      $i = Get-Task $pos[1] $(if ($all) { 'any' } else { 'open' })
      $end = Get-BlockEnd $i
      for (; $i -le $end; $i++) { Show $i }
    }
    'find' { Find-Tasks $pos[1] $all }
  }
}

try {
  Invoke-Tasks $args
} catch {
  $code = $_.Exception.Data['code']
  if ($null -eq $code) { $code = 1 }
  [Console]::Error.Write("tasks-list: $($_.Exception.Message)`n")
  exit $code
}
exit 0
