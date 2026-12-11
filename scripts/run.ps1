# BlockCode AI 2.0 — запуск (Windows PowerShell 5.1+ / PowerShell 7).
#
#   .\scripts\run.ps1 prod      production одной командой: собирает frontend (если нет frontend\dist),
#                               backend раздаёт интерфейс сам — http://127.0.0.1:8765/
#   .\scripts\run.ps1 dev       разработка: backend :8765 (отдельный процесс) + dev-сервер Vite :5173
#   .\scripts\run.ps1 backend   только backend (API и /docs)
#
# Конфигурация: переменные BLOCKCODE_* (см. .env.example); файл .env в корне читается автоматически.
# ВНИМАНИЕ: скрипт не проверялся на Windows (в среде разработки Windows нет) — см. docs/QA/INSTALL_CHECK.md.
param([ValidateSet('prod', 'dev', 'backend')][string]$Mode = 'prod')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Venv = if ($env:VENV) { $env:VENV } else { Join-Path $Root '.venv' }
$VenvPy = Join-Path $Venv 'Scripts\python.exe'
if (-not (Test-Path $VenvPy)) { throw "Нет окружения ${Venv}: сначала выполните scripts\install.ps1" }

$EnvFile = Join-Path $Root '.env'
if (Test-Path $EnvFile) {
  foreach ($line in Get-Content $EnvFile) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
      [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
  }
}
$HostAddr = if ($env:BLOCKCODE_HOST) { $env:BLOCKCODE_HOST } else { '127.0.0.1' }
$Port = if ($env:BLOCKCODE_PORT) { $env:BLOCKCODE_PORT } else { '8765' }
$UvArgs = @('-m', 'uvicorn', 'blockcode.api.app:app', '--host', $HostAddr, '--port', $Port)

switch ($Mode) {
  'prod' {
    $Dist = Join-Path $Root 'frontend\dist'
    if (-not (Test-Path (Join-Path $Dist 'index.html'))) {
      Write-Host '==> frontend\dist не найден — сборка (npm run build)'
      Push-Location (Join-Path $Root 'frontend'); try { npm run build; if ($LASTEXITCODE -ne 0) { throw 'Сборка frontend не удалась' } } finally { Pop-Location }
    }
    if (-not $env:BLOCKCODE_STATIC_DIR) { $env:BLOCKCODE_STATIC_DIR = $Dist }
    # Сайт и Developer Center (/site/), если собран: cd website; npm ci; npm run build
    $SiteDist = Join-Path $Root 'website\dist'
    if (-not $env:BLOCKCODE_SITE_DIR -and (Test-Path (Join-Path $SiteDist 'index.html'))) {
      $env:BLOCKCODE_SITE_DIR = $SiteDist
      Write-Host "==> Сайт и документация: http://${HostAddr}:${Port}/site/"
    }
    Write-Host "==> BlockCode AI: http://${HostAddr}:${Port}/  (Ctrl+C — остановить)"
    & $VenvPy @UvArgs
  }
  'backend' {
    Write-Host "==> Backend: http://${HostAddr}:${Port}/api/health, документация API: http://${HostAddr}:${Port}/docs"
    & $VenvPy @UvArgs
  }
  'dev' {
    Remove-Item Env:BLOCKCODE_STATIC_DIR -ErrorAction SilentlyContinue
    if (-not $env:BLOCKCODE_BACKEND_URL) { $env:BLOCKCODE_BACKEND_URL = "http://${HostAddr}:${Port}" }
    $Back = Start-Process -FilePath $VenvPy -ArgumentList $UvArgs -PassThru -NoNewWindow
    Write-Host "==> Backend: http://${HostAddr}:${Port} (pid $($Back.Id)); интерфейс: http://127.0.0.1:5173/"
    Push-Location (Join-Path $Root 'frontend')
    try { npx vite --host 127.0.0.1 --port 5173 }
    finally { Pop-Location; Stop-Process -Id $Back.Id -ErrorAction SilentlyContinue }
  }
}
