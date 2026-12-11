# BlockCode AI 2.0 — проверки (те же, что в CI, .github/workflows/ci.yml).
#
#   .\scripts\test.ps1            backend (ruff, mypy, pytest, ссылки в документации) + frontend (tsc, ESLint, vitest, токены, vite build)
#   .\scripts\test.ps1 backend    только backend
#   .\scripts\test.ps1 frontend   только frontend
#
# E2E-сценарии (frontend\e2e\*.mjs) рассчитаны на Linux и Chrome по пути CHROME; на Windows не проверялись.
# ВНИМАНИЕ: скрипт не проверялся на Windows (в среде разработки Windows нет) — см. docs/QA/INSTALL_CHECK.md.
param([ValidateSet('all', 'backend', 'frontend')][string]$What = 'all')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Venv = if ($env:VENV) { $env:VENV } else { Join-Path $Root '.venv' }
$VenvPy = Join-Path $Venv 'Scripts\python.exe'
if (-not (Test-Path $VenvPy)) { throw "Нет окружения ${Venv}: сначала выполните scripts\install.ps1" }

function Say($msg) { Write-Host "`n==> $msg" }
function Invoke-Checked([scriptblock]$cmd) { & $cmd; if ($LASTEXITCODE -ne 0) { throw "Проверка не пройдена (код $LASTEXITCODE)" } }

function Test-Backend {
  Push-Location $Root
  try {
    Say 'Backend: ruff'; Invoke-Checked { & $VenvPy -m ruff check backend }
    Set-Location (Join-Path $Root 'backend')
    Say 'Backend: mypy'; Invoke-Checked { & $VenvPy -m mypy blockcode }
    Say 'Backend: pytest'; Invoke-Checked { & $VenvPy -m pytest -p no:cacheprovider -o addopts= -q }
    Say 'Документация: ссылки'; Invoke-Checked { & $VenvPy (Join-Path $Root 'scripts/check_md_links.py') }
  } finally { Pop-Location }
}

function Test-Frontend {
  Push-Location (Join-Path $Root 'frontend')
  try {
    Say 'Frontend: tsc -b'; Invoke-Checked { npx tsc -b }
    Say 'Frontend: ESLint'; Invoke-Checked { npm run lint }
    Say 'Frontend: vitest'; Invoke-Checked { npx vitest run }
    Say 'Frontend: токены'; Invoke-Checked { npm run check:tokens }
    Say 'Frontend: vite build'; Invoke-Checked { npx vite build }
  } finally { Pop-Location }
}

if ($What -in @('all', 'backend')) { Test-Backend }
if ($What -in @('all', 'frontend')) { Test-Frontend }
Say 'Проверки пройдены'
