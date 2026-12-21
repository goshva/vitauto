# Default: verify and start. Use -Migrate <database> only during maintenance.
[CmdletBinding()]
param([ValidateNotNullOrEmpty()][string]$Migrate, [switch]$StopExisting)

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
$lock = [IO.File]::Open("$logDir\startup.lock", 'OpenOrCreate', 'ReadWrite', 'None')
try {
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
        if ($StopExisting) {
            $holders = @(netstat -ano 2>$null | Select-String ":$port\s+.*LISTENING" | ForEach-Object { ($_ -split '\s+')[-1] } | Where-Object { $_ -match '^\d+$' } | Select-Object -Unique)
            foreach ($holder in $holders) {
                Write-Host "Stopping process $holder holding port $port"
                Stop-Process -Id $holder -Force -ErrorAction SilentlyContinue
            }
            Start-Sleep -Seconds 2
            $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
            if ($listeners.Port -contains $port) { throw "Port $port still in use after stopping listeners." }
        } else {
            throw "Port $port already in use. Stop the existing service before restarting or migrating, or rerun with -StopExisting."
        }
    }

    if ($PSBoundParameters.ContainsKey('Migrate')) {
        if ($Migrate -cne $target.database) { throw 'Database name mismatch. Migration cancelled.' }
        Invoke-BunStep @('install', '--frozen-lockfile')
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
    $vitaProcess = Start-Process -FilePath $bun -ArgumentList 'run','src/server.ts' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
        -RedirectStandardOutput "$log.out.log" -RedirectStandardError "$log.err.log" -PassThru
    $vitaPid = $vitaProcess.Id
    Write-Host ('Started ' + $vitaPid + ' - logs ' + $log + '.*.log')
    $uri = "http://127.0.0.1:$port/ready"
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 1
        if ($vitaProcess.HasExited) { throw 'Server exited. See ' + $log + '.err.log' }
        try { $state = Invoke-RestMethod -Uri $uri -TimeoutSec 2 -ErrorAction Stop }
        catch { continue }
        if ($state.ready -is [bool] -and $state.ready -and $state.db -eq 'up' -and !$vitaProcess.HasExited) {
            Write-Host ('Ready: ' + $uri)
            return
        }
    }
    throw 'Readiness failed. Check ' + $vitaPid + ' and ' + $log + '.err.log before retrying.'
} finally {
    $lock.Dispose()
}