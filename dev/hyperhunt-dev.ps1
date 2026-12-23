param(
  [string]$Branch = "",
  [string]$Emulator = $env:HH_EMULATOR
)

# HyperHunt one-click test launcher.
# Double-click dev\test.bat. It then:
#   1. fetches the NEWEST pushed code (newest remote branch, or `test.bat main`)
#   2. flutter pub get
#   3. boots your Android emulator if one isn't already running
#   4. flutter run (with your .env), and while the app is open it checks
#      GitHub every 20s - a new push is pulled and hot-restarted into the
#      running app automatically. Keys: r = reload, R = restart, q = quit.
# Your own uncommitted changes are never touched: if the tree is dirty the
# launcher runs YOUR code as-is and turns auto-update off.
# Optional overrides: HH_FLUTTER, HH_ADB, HH_EMULATOR environment variables.

# "Continue", not "Stop": git writes ordinary progress to stderr, and
# Windows PowerShell 5 turns redirected stderr into a fake fatal error
# under Stop. Real failures are caught via exit-code checks below.
$ErrorActionPreference = "Continue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$AppDir = Join-Path $RepoRoot "app"
$EnvFile = Join-Path $RepoRoot ".env"

function Find-Exe([string]$name, [string[]]$fallbacks) {
  $c = Get-Command $name -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($f in $fallbacks) { if ($f -and (Test-Path $f)) { return $f } }
  throw "$name was not found. Add it to PATH or set HH_FLUTTER / HH_ADB."
}

$Flutter = $env:HH_FLUTTER
if (-not $Flutter) {
  $Flutter = Find-Exe "flutter" @(
    "G:\Google Takeout\flutter\bin\flutter.bat",
    "C:\flutter\bin\flutter.bat",
    "$env:LOCALAPPDATA\flutter\bin\flutter.bat")
}
$Adb = $env:HH_ADB
if (-not $Adb) {
  $Adb = Find-Exe "adb" @("$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe")
}

Set-Location $RepoRoot
Write-Host ""
Write-Host "=== HyperHunt one-click test ===" -ForegroundColor Green

git fetch origin --prune 2>$null | Out-Null
$AutoPull = $true
# dev/ (this launcher) is excluded: hot-fixes written straight to disk
# must not flip the repo into as-is mode; checkout -f below re-syncs them.
$dirty = git status --porcelain --untracked-files=no -- . ":(exclude)dev"
if ($dirty) {
  Write-Host "Uncommitted local changes found - running your code AS-IS (auto-update off)." -ForegroundColor Yellow
  $RunBranch = (git branch --show-current)
  $AutoPull = $false
} else {
  if (-not $Branch) {
    $newest = git for-each-ref --sort=-committerdate --format="%(refname:short)" refs/remotes/origin |
      Where-Object { $_ -and ($_ -notmatch "origin/HEAD") } | Select-Object -First 1
    $Branch = $newest -replace "^origin/", ""
  }
  $RunBranch = $Branch
  Write-Host ("Newest code is on: " + $RunBranch)
  # Untracked files that the incoming branch also contains (e.g. this
  # launcher on its first run) would block checkout - park them in a
  # backup folder first; git then restores the tracked versions.
  $incoming = git ls-tree -r --name-only ("origin/" + $RunBranch)
  $untracked = git ls-files --others --exclude-standard
  $collide = @($untracked | Where-Object { $incoming -contains $_ })
  if ($collide.Count -gt 0) {
    $bak = Join-Path $RepoRoot (".hh-backup\" + (Get-Date -Format "yyyyMMdd-HHmmss"))
    foreach ($f in $collide) {
      $dest = Join-Path $bak $f
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
      Move-Item -Force (Join-Path $RepoRoot $f) $dest
    }
    Write-Host ("Parked " + $collide.Count + " untracked file(s) in " + $bak) -ForegroundColor Yellow
  }
  git checkout -f -B hh-test ("origin/" + $RunBranch) 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw ("Could not check out origin/" + $RunBranch + " - run 'git status' in the repo to see what's in the way.") }
}
Write-Host ("Running: " + (git log -1 --format="%h  %s"))

Set-Location $AppDir
Write-Host "Fetching packages..."
& $Flutter pub get | Out-Null
if ($LASTEXITCODE -ne 0) { throw "flutter pub get failed - run it by hand in app\ to see why." }

$have = (& $Adb devices) | Select-String -Pattern "device$" | Where-Object { $_ -notmatch "List of devices" }

# A leftover emulator (booted by Android Studio or an older run) never
# got our -dns-server fix, so the app shows "Something went wrong" while
# Chrome (own DNS) works. Detect broken DNS on a RUNNING emulator and
# reboot it with the fix. Physical devices are never touched.
if ($have) {
  $emuSerial = ((& $Adb devices) | Where-Object { $_ -match "^emulator-\d+\s+device$" } |
    Select-Object -First 1)
  if ($emuSerial) {
    $emuSerial = ($emuSerial -split "\s+")[0]
    $pingOut = (& $Adb -s $emuSerial shell "ping -c 1 -w 4 supabase.co" 2>&1) | Out-String
    if ($pingOut -match "bad address|unknown host|Name or service not known") {
      Write-Host "Running emulator has broken DNS - rebooting it with fixed DNS..."
      & $Adb -s $emuSerial emu kill 2>$null | Out-Null
      Start-Sleep -Seconds 6
      $have = $null  # fall through to the boot-with-DNS path below
    }
  }
}

if (-not $have) {
  # The SDK's own emulator.exe lists AVDs as plain text (the console
  # encoding mangles `flutter emulators`' bullet characters).
  $EmuExe = Join-Path (Split-Path -Parent (Split-Path -Parent $Adb)) "emulator\emulator.exe"
  if (-not (Test-Path $EmuExe)) { $EmuExe = Join-Path $env:LOCALAPPDATA "Android\Sdk\emulator\emulator.exe" }
  if (-not (Test-Path $EmuExe)) { $EmuExe = $null }
  if (-not $Emulator -and $EmuExe) {
    $Emulator = & $EmuExe -list-avds 2>$null |
      Where-Object { $_ -and $_.Trim() -match "^[A-Za-z0-9._-]+$" } |
      Select-Object -First 1
    if ($Emulator) { $Emulator = $Emulator.Trim() }
  }
  if (-not $Emulator) {
    $row = (& $Flutter emulators 2>$null) | Where-Object { $_ -match "android" } | Select-Object -First 1
    if ($row) { $Emulator = ($row.Trim() -split "\s+")[0] }
  }
  if (-not $Emulator) { throw "No Android emulator found. Create one in Android Studio > Device Manager, or set HH_EMULATOR to your AVD name." }
  Write-Host ("Booting emulator: " + $Emulator + " (first boot can take a minute)")
  # Explicit DNS: a directly-booted AVD sometimes gets broken system DNS
  # (Chrome still works there - it brings its own DNS - but apps don't).
  if ($EmuExe) { Start-Process $EmuExe -ArgumentList @("-avd", $Emulator, "-dns-server", "8.8.8.8,1.1.1.1") | Out-Null }
  else { & $Flutter emulators --launch $Emulator | Out-Null }
  & $Adb wait-for-device
  $boot = ""
  while ("$boot".Trim() -ne "1") { Start-Sleep -Seconds 2; $boot = & $Adb shell getprop sys.boot_completed 2>$null }
  Write-Host "Emulator ready."
} else {
  Write-Host "Emulator already running."
}

# Pin flutter run to the Android device so it never picks Windows/Chrome.
$serialLine = (& $Adb devices) | Where-Object { $_ -match "^\S+\s+device$" } | Select-Object -First 1
$runArgs = "run"
if ($serialLine) { $runArgs += " -d " + ($serialLine -split "\s+")[0] }
if (Test-Path $EnvFile) { $runArgs += " --dart-define-from-file=../.env" }
Write-Host "Launching HyperHunt..." -ForegroundColor Green
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = "cmd.exe"
$psi.Arguments = "/c `"$Flutter`" $runArgs"
$psi.WorkingDirectory = $AppDir
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$p = [System.Diagnostics.Process]::Start($psi)

if ($AutoPull) {
  Write-Host ""
  Write-Host ("Auto-update ON - new pushes to " + $RunBranch + " hot-restart into the app.") -ForegroundColor Cyan
}
Write-Host "Keys: r = hot reload   R = hot restart   q = quit"
$last = git -C $RepoRoot rev-parse ("origin/" + $RunBranch) 2>$null
$timer = [System.Diagnostics.Stopwatch]::StartNew()
while (-not $p.HasExited) {
  if ([Console]::KeyAvailable) {
    $k = [Console]::ReadKey($true)
    $p.StandardInput.Write($k.KeyChar)
    $p.StandardInput.Flush()
    if ($k.KeyChar -eq "q") { break }
  }
  if ($AutoPull -and $timer.Elapsed.TotalSeconds -ge 20) {
    $timer.Restart()
    git -C $RepoRoot fetch origin $RunBranch 2>$null | Out-Null
    $now = git -C $RepoRoot rev-parse ("origin/" + $RunBranch) 2>$null
    if ($now -and $now -ne $last) {
      Write-Host ""
      Write-Host ">> New update pushed - pulling + hot restarting..." -ForegroundColor Cyan
      $pubBefore = (Get-FileHash (Join-Path $AppDir "pubspec.yaml")).Hash
      git -C $RepoRoot reset --hard ("origin/" + $RunBranch) | Out-Null
      $last = $now
      $pubAfter = (Get-FileHash (Join-Path $AppDir "pubspec.yaml")).Hash
      if ($pubBefore -ne $pubAfter) {
        Write-Host ">> pubspec.yaml changed: close this window and double-click test.bat again to pick up new packages." -ForegroundColor Yellow
      }
      $p.StandardInput.Write("R")
      $p.StandardInput.Flush()
    }
  }
  Start-Sleep -Milliseconds 100
}
if (-not $p.HasExited) {
  try { $p.StandardInput.Write("q"); $p.StandardInput.Flush(); $p.WaitForExit(10000) | Out-Null } catch {}
}
Write-Host "Done."
