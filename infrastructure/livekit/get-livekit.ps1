# Download the Windows LiveKit server into tools\livekit and verify its checksum.
# Run from the project root with powershell -ExecutionPolicy Bypass -File scripts\get-livekit.ps1
param([string]$Version = "1.13.11")

$ErrorActionPreference = "Stop"
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$dir = Join-Path $root "tools\livekit"
$name = "livekit_${Version}_windows_amd64.zip"
$base = "https://github.com/livekit/livekit/releases/download/v$Version"

New-Item -ItemType Directory -Force $dir | Out-Null
$zip = Join-Path $dir $name

Write-Host "Скачиваю $name ..."
Invoke-WebRequest "$base/$name" -OutFile $zip -UseBasicParsing

$raw = (Invoke-WebRequest "$base/checksums.txt" -UseBasicParsing).Content
$sums = if ($raw -is [byte[]]) { [Text.Encoding]::UTF8.GetString($raw) } else { $raw }
$expected = (($sums -split "`n") | Where-Object { $_ -match [regex]::Escape($name) } | Select-Object -First 1).Split(" ")[0].Trim()
$actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()

if (-not $expected -or $expected -ne $actual) {
    Remove-Item $zip
    throw "Контрольная сумма не совпала! ожидалось '$expected', получено '$actual'"
}

Expand-Archive $zip -DestinationPath $dir -Force
Remove-Item $zip
Write-Host "Готово: $(Join-Path $dir 'livekit-server.exe')"
