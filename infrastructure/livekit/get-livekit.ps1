# Download the Windows LiveKit server into tools\livekit and verify its checksum.
# Run from the project root with powershell -ExecutionPolicy Bypass -File scripts\get-livekit.ps1
param([ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version = "1.14.1")

$ErrorActionPreference = "Stop"
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$dir = Join-Path $root "tools\livekit"
$name = "livekit_${Version}_windows_amd64.zip"
$base = "https://github.com/livekit/livekit/releases/download/v$Version"

New-Item -ItemType Directory -Force $dir | Out-Null
$zip = Join-Path $dir $name

# Pin the default release to the SHA-256 published on GitHub.
if ($Version -eq '1.14.1') {
    $expected = 'e97e314cde8907ed0a99aebca43f569f9e1ddb0a04e995c37bd04c4acf202734'
} else {
    $raw = (Invoke-WebRequest "$base/checksums.txt" -UseBasicParsing).Content
    $sums = if ($raw -is [byte[]]) { [Text.Encoding]::UTF8.GetString($raw) } else { $raw }
    $pattern = '(?m)^([a-fA-F0-9]{64})\s+\*?' + [regex]::Escape($name) + '\s*$'
    if ($sums -notmatch $pattern) { throw "No checksum found for $name" }
    $expected = $Matches[1]
}

if (-not (Test-Path -LiteralPath $zip)) {
    Write-Host "Downloading $name ..."
    Invoke-WebRequest "$base/$name" -OutFile $zip -UseBasicParsing
}

if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) {
    throw "Invalid checksum. Remove $zip and retry."
}
Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force
Remove-Item -LiteralPath $zip
Write-Host "Installed LiveKit $Version in $dir"
