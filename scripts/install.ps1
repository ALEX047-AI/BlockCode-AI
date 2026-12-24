# BlockCode AI 2.0 — установка зависимостей (Windows PowerShell 5.1+ / PowerShell 7).
#
#   .\scripts\install.ps1            backend (venv .venv + lock-файлы) и frontend (npm ci)
#   .\scripts\install.ps1 -Prod      то же + production-сборка frontend (frontend\dist)
#   .\scripts\install.ps1 -NoDev     без инструментов разработки backend (pytest, ruff, mypy)
#
# Требования: Python 3.12+ (команда py или python), Node.js 22+ и npm.
# Если запуск скриптов запрещён политикой: powershell -ExecutionPolicy Bypass -File scripts\install.ps1
# ВНИМАНИЕ: скрипт не проверялся на Windows (в среде разработки Windows нет) — см. docs/QA/INSTALL_CHECK.md.
param([switch]$Prod, [switch]$NoDev)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Venv = if ($env:VENV) { $env:VENV } else { Join-Path $Root '.venv' }

function Say($msg) { Write-Host "`n==> $msg" }
function Invoke-Checked([scriptblock]$cmd) { & $cmd; if ($LASTEXITCODE -ne 0) { throw "Команда завершилась с кодом $LASTEXITCODE" } }

Say 'Проверка Python'
# Сначала python (у нового установщика Python для Windows команда py может не передавать аргументы
# и открывать интерактивную консоль), затем py -3. Версия проверяется по выводу --version, без -c.
function Get-PyVersion([string]$exe, [string[]]$extra) {
  try { $out = (& $exe @extra --version 2>&1 | Out-String).Trim() } catch { return $null }
  if ($LASTEXITCODE -ne 0 -or $out -notmatch '^Python (\d+)\.(\d+)') { return $null }
  return [version]"$($Matches[1]).$($Matches[2])"
}
$Python = $null; $PyArgs = @()
$candidates = @()
if ($env:PYTHON) { $candidates += ,@($env:PYTHON, @()) }
if (Get-Command python -ErrorAction SilentlyContinue) { $candidates += ,@('python', @()) }
if (Get-Command py -ErrorAction SilentlyContinue) { $candidates += ,@('py', @('-3')) }
foreach ($c in $candidates) {
  $v = Get-PyVersion $c[0] $c[1]
  if ($v -and $v -ge [version]'3.12') { $Python = $c[0]; $PyArgs = $c[1]; Write-Host "$($c[0]) $($c[1] -join ' '): Python $v"; break }
}
if (-not $Python) { throw 'Нужен Python 3.12+ (команда python или py). Можно указать путь в переменной PYTHON.' }

Say 'Проверка Node.js'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js не найден: установите Node.js 22+' }
$NodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($NodeMajor -lt 22) { throw "Нужен Node.js 22+, найден $(node --version)" }

Say "Виртуальное окружение: $Venv"
$VenvPy = Join-Path $Venv 'Scripts\python.exe'
if (-not (Test-Path $VenvPy)) { Invoke-Checked { & $Python @PyArgs -m venv $Venv } }
Invoke-Checked { & $VenvPy -m pip install --upgrade pip }
$Lock = if ($NoDev) { 'requirements.lock' } else { 'requirements-dev.lock' }
Invoke-Checked { & $VenvPy -m pip install -r (Join-Path $Root "backend\$Lock") }
Invoke-Checked { & $VenvPy -m pip install --no-deps -e (Join-Path $Root 'backend') }

Say 'Зависимости frontend (npm ci)'
Push-Location (Join-Path $Root 'frontend')
try {
  Invoke-Checked { npm ci }
  if ($Prod) { Say 'Production-сборка frontend'; Invoke-Checked { npm run build } }
} finally { Pop-Location }

Say 'Готово'
Write-Host 'Запуск для разработки:     .\scripts\run.ps1 dev'
Write-Host 'Production одной командой: .\scripts\run.ps1 prod   (http://127.0.0.1:8765/)'
Write-Host 'Проверки:                  .\scripts\test.ps1'
