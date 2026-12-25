#Requires -Version 5.1
# Run the local Dadis stack. -Check verifies startup and then stops both services.
[CmdletBinding()]
param(
    [switch]$Desktop,
    [switch]$NoBrowser,
    [switch]$Check,
    [switch]$TestVoice
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$livekitExe = Join-Path $root 'tools\livekit\livekit-server.exe'
$envPath = Join-Path $root '.env'

function Get-DadisSetting([string]$Name, [string]$Default = '') {
    # Match dotenvy's precedence for the simple assignments in .env.example.
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ($null -ne $value) { return $value }
    foreach ($line in $settings) {
        if ($line -cmatch "^\s*(?:export\s+)?$Name\s*=\s*(.*?)\s*$") {
            return ($Matches[1] -replace '\s+#.*$', '').Trim().Trim('"', "'")
        }
    }
    return $Default
}

# The same address and code go into the client and to the server. Returns the previous values.
function Set-DadisVariables([hashtable]$Values) {
    $previous = @{}
    foreach ($name in $Values.Keys) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name)
        # New versions of PowerShell would keep an empty variable instead of removing it.
        if ($null -eq $Values[$name]) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
        else { Set-Item "Env:$name" $Values[$name] }
    }
    return $previous
}

function Assert-DadisPorts([int]$Port) {
    $network = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    $tcp = $network.GetActiveTcpListeners().Port
    foreach ($number in @($Port, 7880, 7881)) {
        if ($tcp -contains $number) { throw "TCP port $number is busy. Close the other service and retry." }
    }
    if ($network.GetActiveUdpListeners().Port -contains 7882) {
        throw 'UDP port 7882 is busy. Close the other service and retry.'
    }
}

function Wait-DadisService([Diagnostics.Process]$Process, [string]$Name, [string]$Url) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt 20) {
        if ($Process.HasExited) { throw "$Name stopped during startup (exit code $($Process.ExitCode))." }
        $request = [Net.WebRequest]::CreateHttp($Url)
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1000
        try {
            $response = $request.GetResponse()
            try {
                if ([int]$response.StatusCode -eq 200) { return }
            } finally { $response.Dispose() }
        } catch [Net.WebException] {
            if ($_.Exception.Response) { $_.Exception.Response.Dispose() }
        }
        Start-Sleep -Milliseconds 250
    }
    throw "$Name did not respond at $Url within 20 seconds."
}

if ($Desktop -and ($Check -or $NoBrowser)) {
    throw 'Use -Desktop on its own or with -TestVoice.'
}
if (-not (Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js with npm and reopen PowerShell.'
}
if (-not (Get-Command cargo.exe -CommandType Application -ErrorAction SilentlyContinue)) {
    throw 'Install Rust with Cargo and reopen PowerShell.'
}
if ($TestVoice -and ($Check -or -not (Get-Command node.exe -ErrorAction SilentlyContinue) -or
    -not (Test-Path -LiteralPath (Join-Path $root 'tests\voice\node_modules\playwright-core')))) {
    throw 'Use -TestVoice without -Check. Install Node.js and run npm.cmd ci --prefix tests/voice first.'
}
if (-not (Test-Path -LiteralPath $livekitExe -PathType Leaf)) {
    throw 'LiveKit is missing. Run scripts\get-livekit.ps1 from the project root first.'
}
if (-not (Test-Path -LiteralPath (Join-Path $root 'client/node_modules/.bin/vite.cmd'))) {
    npm.cmd ci --prefix (Join-Path $root 'client') --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) { throw 'Client dependency installation failed.' }
}
if ($TestVoice) {
    # The test starts its own server with temporary accounts, so local accounts stay as they are.
    $options = @('calls')
    if ($Desktop) { $options += '--desktop' }
    node.exe (Join-Path $root 'tests\voice\run.mjs') @options
    if ($LASTEXITCODE -ne 0) { throw 'Voice test failed.' }
    return
}
$installed = & $livekitExe --version
if ($LASTEXITCODE -ne 0 -or $installed -notmatch 'version (\d+\.\d+\.\d+)') {
    throw 'Unable to verify LiveKit. Run scripts\get-livekit.ps1.'
}
if ([version]$Matches[1] -lt [version]'1.14.0') {
    Write-Warning 'LiveKit is outdated. Run scripts\get-livekit.ps1 to install the tested release.'
}
if (-not (Test-Path -LiteralPath $envPath)) {
    [IO.File]::Copy((Join-Path $root '.env.example'), $envPath, $false)
    Write-Host 'Created .env from .env.example.'
}
$settings = Get-Content -LiteralPath $envPath -Encoding UTF8
if ((Get-DadisSetting 'DADIS_ENV' 'development') -cne 'development') {
    throw 'The local launcher requires DADIS_ENV=development.'
}
if ((Get-DadisSetting 'LIVEKIT_URL') -notmatch '^ws://(localhost|127\.0\.0\.1):7880/?$' -or
    (Get-DadisSetting 'LIVEKIT_API_KEY') -cne 'devkey' -or
    (Get-DadisSetting 'LIVEKIT_API_SECRET') -cne 'secret') {
    throw 'Use the local LiveKit URL and development credentials from .env.example.'
}
if (-not (Get-DadisSetting 'WEB_DIR' 'client/dist')) {
    throw 'The local web launcher requires WEB_DIR=client/dist.'
}
$address = Get-DadisSetting 'SERVER_ADDR' '127.0.0.1:3000'
if ($address -notmatch '^(127\.0\.0\.1|localhost):([1-9]\d{0,4})$') {
    throw 'Set SERVER_ADDR to a local address, for example 127.0.0.1:3000.'
}
$port = [int]$Matches[2]
if ($port -gt 65535 -or $port -in 7880, 7881) { throw 'Invalid or reserved SERVER_ADDR port.' }
$url = "http://$address/"
# An older .env has no such lines.
$lobbyKey = Get-DadisSetting 'DADIS_LOBBY_KEY' 'local-lobby-code'
$variables = @{
    DADIS_LOBBY_KEY = $lobbyKey
    DADIS_DATA_DIR = Get-DadisSetting 'DADIS_DATA_DIR' 'target/local'
    VITE_DADIS_LOBBY_CODE = $lobbyKey
    # As on the server, see server/vps/system/livekit.yaml.
    LIVEKIT_CONFIG = 'token_revocation: { enabled: true }'
}
if ($Desktop) {
    $variables.VITE_DADIS_SERVER_URL = "http://$address"
    $variables.DADIS_DESKTOP_LOBBY_KEY = $lobbyKey
}
Assert-DadisPorts $port

$desktopApp = $null
$livekit = $null
$server = $null
$previous = Set-DadisVariables $variables
Push-Location -LiteralPath $root
try {
    if ($Desktop) {
        npm.cmd --prefix client run desktop:build
    } else {
        npm.cmd --prefix client run build
    }
    if ($LASTEXITCODE -ne 0) { throw 'Dadis client build failed.' }

    cargo.exe build --locked -p dadis-server --target-dir target
    if ($LASTEXITCODE -ne 0) { throw 'Dadis build failed.' }

    # Launch the executable directly so the process handle belongs to the actual server.
    $serverExe = Join-Path $root 'target\debug\dadis-server.exe'
    $start = @{ WorkingDirectory = $root; WindowStyle = 'Hidden'; PassThru = $true }
    $livekit = Start-Process @start -FilePath $livekitExe -ArgumentList '--dev', '--bind', '127.0.0.1', '--udp-port', '7882'
    Wait-DadisService $livekit 'LiveKit' 'http://127.0.0.1:7880/'
    $server = Start-Process @start -FilePath $serverExe
    Wait-DadisService $server 'Dadis' $url

    Write-Host "Dadis is ready at $url"
    if ($Check) { return }
    if ($Desktop) {
        $desktopApp = Start-Process -FilePath (Join-Path $root 'target/release/Dadis.exe') -WorkingDirectory $root -PassThru
    } elseif (-not $NoBrowser) {
        Start-Process -FilePath $url
    }
    Write-Host 'Press Ctrl+C to stop both services.'
    while ($true) {
        if ($null -ne $desktopApp -and $desktopApp.HasExited) {
            if ($desktopApp.ExitCode -ne 0) { throw "Dadis exited with code $($desktopApp.ExitCode)." }
            break
        }
        if ($livekit.HasExited) { throw 'LiveKit stopped unexpectedly.' }
        if ($server.HasExited) { throw 'Dadis stopped unexpectedly.' }
        Start-Sleep -Milliseconds 500
    }
} finally {
    # Stop only processes started by this invocation, including on Ctrl+C.
    foreach ($child in @($desktopApp, $server, $livekit)) {
        if ($null -eq $child) { continue }
        try {
            if (-not $child.HasExited) {
                $child.Kill()
                if (-not $child.WaitForExit(5000)) { Write-Warning "Process $($child.Id) is still exiting." }
            }
        } catch { Write-Warning "Could not stop process $($child.Id): $_" }
        finally { $child.Dispose() }
    }
    $null = Set-DadisVariables $previous
    Pop-Location
}
