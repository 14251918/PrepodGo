$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Install and start Docker Desktop (Linux containers / WSL2).'
}
docker info --format '{{.OSType}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker engine is not available. Start Docker Desktop.' }
docker buildx build --platform linux/amd64 --progress=plain --output type=local,dest=dist .
if ($LASTEXITCODE -ne 0) { throw "Docker build failed with exit code $LASTEXITCODE." }
$apk = Join-Path $PSScriptRoot 'dist\PrepodGo-0.3.3-arm64.apk'
if (-not (Test-Path $apk)) { throw "APK not found: $apk" }
Write-Host "APK: $apk"
