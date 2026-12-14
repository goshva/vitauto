# Default: verify and start. Use -Migrate <database> only during maintenance.
[CmdletBinding()]
param([ValidateNotNullOrEmpty()][string]$Migrate)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$bun = (Get-Command bun.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (!$bun) {
    $bun = @("$env:LOCALAPPDATA\Bun\bun.exe", "$HOME\.bun\bin\bun.exe") |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if (!$bun) { throw 'Bun not found.' }

function Invoke-BunStep([string[]]$Arguments) {
    Write-Host "== bun $Arguments =="
    & $bun @Arguments
    if ($LASTEXITCODE -ne 0) { throw "bun $Arguments failed ($LASTEXITCODE). Stopping." }
}

$logDir = Join-Path $PSScriptRoot '.tmp\server'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
# An exclusive handle is released even when PowerShell exits unexpectedly.
$lock = [IO.File]::Open("$logDir\startup.lock", 'OpenOrCreate', 'ReadWrite', 'None')
try {
    # Let Bun load the same .env files as the application. Never print the URL.
    $config = & $bun -e @'
let url;
try { url = new URL(process.env.DATABASE_URL) } catch { process.exit(1) }
const database = decodeURIComponent(url.pathname.slice(1));
const port = Number(process.env.PORT ?? 18190);
if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
    !database || database.includes('/') || url.searchParams.has('dbname') ||
    !Number.isInteger(port) || port < 1 || port > 65535) process.exit(1);
console.log(JSON.stringify({database, host:url.hostname, port}));
'@
    if ($LASTEXITCODE -ne 0 -or !$config) { throw 'Check DATABASE_URL and PORT in .env.' }
    $target = $config | ConvertFrom-Json
    $port = [int]$target.port
    Write-Host "Database $($target.database) on $($target.host)"
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners.Port -contains $port) {
        throw "Port $port already in use. Stop the existing service before restarting or migrating."
    }

    if ($PSBoundParameters.ContainsKey('Migrate')) {
        if ($Migrate -cne $target.database) { throw 'Database name mismatch. Migration cancelled.' }
        Invoke-BunStep @('install', '--frozen-lockfile')
        # Isolate each pre-migration snapshot from normal backup rotation.
        $dir = 'backups/pre-migration/' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
        Invoke-BunStep @('run', 'backup', '--dir', $dir)
        $files = @(Get-ChildItem -LiteralPath $dir -Filter '*.dump' -File)
        if ($files.Count -ne 1 -or !$files[0].Length) { throw 'Missing or empty backup.' }
        $manifest = Get-Content -LiteralPath ($files[0].FullName -replace '\.dump$', '.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($manifest.database -cne $Migrate -or $manifest.fileSha256 -ne (Get-FileHash -LiteralPath $files[0].FullName -Algorithm SHA256).Hash) {
            throw 'Backup database or checksum mismatch.'
        }
        Invoke-BunStep @('run', 'db:migrate')
    }
    Invoke-BunStep @('run', 'db:verify')

    $log = "$logDir\$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')"
    $server = Start-Process -FilePath $bun -ArgumentList 'run','src/server.ts' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
        -RedirectStandardOutput "$log.out.log" -RedirectStandardError "$log.err.log" -PassThru
    Write-Host "PID $($server.Id) - logs $log.*.log"
    $uri = "http://127.0.0.1:$port/ready"
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 1
        if ($server.HasExited) { throw "Server exited. See $log.err.log" }
        try { $state = Invoke-RestMethod -Uri $uri -TimeoutSec 2 -ErrorAction Stop }
        catch { continue }
        if ($state.ready -is [bool] -and $state.ready -and $state.db -eq 'up' -and !$server.HasExited) {
            Write-Host "Ready: $uri"
            return
        }
    }
    throw "Readiness failed. Check PID $($server.Id) and $log.err.log before retrying."
} finally {
    $lock.Dispose()
}
