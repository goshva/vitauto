# start-local.ps1 — локальный контур vitauto: git pull -> миграции -> все сиды -> запуск сервера
# Кладётся в корень проекта и запускается оттуда (двойным кликом по start-local.bat или из PowerShell).

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

# --- bun: PATH or known install locations ---
$bun = if (Get-Command bun -ErrorAction SilentlyContinue) { 'bun' } `
  elseif (Test-Path "$env:LOCALAPPDATA\Bun\bun.exe") { "$env:LOCALAPPDATA\Bun\bun.exe" } `
  elseif (Test-Path "$HOME\.bun\bin\bun.exe") { "$HOME\.bun\bin\bun.exe" } `
  else { 'bun' }

function Say($msg) { Write-Host ""; Write-Host "== $msg ==" }

function Wait-Health($port, $seconds = 20) {
  for ($i = 0; $i -lt $seconds; $i++) {
    Start-Sleep -Seconds 1
    try {
      $r = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2 -ErrorAction Stop
      Write-Host "health: $($r | ConvertTo-Json -Compress)"
      return $true
    } catch { }
  }
  return $false
}

# --- 1. git pull ---
Say "git pull"
git pull 2>&1 | Out-String | Write-Host
if ($LASTEXITCODE -ne 0) { Write-Warning "git pull exit code $LASTEXITCODE - continuing (maybe uncommitted changes)" }

function Invoke-Stream($cmd, $label) {
  $proc = Start-Process -FilePath $bun -ArgumentList $cmd -WorkingDirectory $root -WindowStyle Hidden `
           -RedirectStandardOutput "$root\$label.out.log" -RedirectStandardError "$root\$label.err.log" -PassThru -Wait
  Get-Content "$root\$label.out.log" -ErrorAction SilentlyContinue | Write-Host
  $err = Get-Content "$root\$label.err.log" -ErrorAction SilentlyContinue
  if ($err) { Write-Host $err }
  return $proc.ExitCode
}

# --- 2. migrations (idempotent: already-applied -> ALREADY-APPLIED) ---
Say "db:migrate"
$code = Invoke-Stream @('run','db:migrate') 'migrate'
if ($code -ne 0) { throw "db:migrate failed with exit code $code" }

# --- 3. all seeds: reference data + all process states (idempotent) ---
Say "db:seed:all (refs + 13 process states)"
$code = Invoke-Stream @('run','db:seed:all') 'seed'
if ($code -ne 0) { throw "db:seed:all failed with exit code $code" }

# --- 4. start server only if the port is free (no duplicate) ---
$port = 18190
$inUse = $false
if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
  $inUse = [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
} else {
  $inUse = [bool]((netstat -ano 2>$null | Select-String ":$port\s+.*LISTENING"))
}
if ($inUse) {
  Say "port $port is already listening - not starting a second instance"
} else {
  Say "starting server: bun run dev (port $port, logs -> server.log / server.err.log)"
  $p = Start-Process -FilePath $bun -ArgumentList 'run','dev' -WorkingDirectory $root -WindowStyle Hidden `
         -RedirectStandardOutput "$root\server.log" -RedirectStandardError "$root\server.err.log" -PassThru
  Write-Host "PID $($p.Id)"
  Start-Sleep -Seconds 6
  $up = [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
  if (-not $up) {
    Write-Warning "port $port not listening after 6s - tail of server.err.log:"
    Get-Content "$root\server.err.log" -Tail 8 -ErrorAction SilentlyContinue | Write-Host
  }
}

# --- 5. health-gate ---
Say "health-check http://127.0.0.1:$port/health"
if (Wait-Health $port) { Say "ready: http://127.0.0.1:$port" } else { throw "server not healthy in 20s: see server.err.log" }