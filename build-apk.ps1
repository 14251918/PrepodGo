$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Invoke-Checked([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Build command failed: exit $LASTEXITCODE" }
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js first.' }
if (-not (Get-Command java -ErrorAction SilentlyContinue)) { throw 'Install a JDK and configure JAVA_HOME first.' }
if (-not $env:ANDROID_HOME) {
    if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT }
    else { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
}
if (-not (Test-Path $env:ANDROID_HOME)) { throw 'Install Android Studio / Android SDK and configure ANDROID_HOME.' }
Invoke-Checked { npm.cmd ci }
Invoke-Checked { npm.cmd run typecheck }
Invoke-Checked { npm.cmd test -- --runInBand }
Invoke-Checked { npx.cmd expo prebuild --platform android }
Push-Location android
try { Invoke-Checked { .\gradlew.bat :app:assembleRelease -PreactNativeArchitectures=arm64-v8a } }
finally { Pop-Location }
$apk = Join-Path $PSScriptRoot 'android\app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apk)) { throw "Expected APK not found: $apk. Inspect android/app/build/outputs/apk/release." }
$out = Join-Path $PSScriptRoot 'PrepodGo-0.3.2-arm64.apk'
Copy-Item $apk $out -Force
Write-Host "APK: $out"
