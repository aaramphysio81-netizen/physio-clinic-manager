$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$startupFolder = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startupFolder "Physio Clinic Manager.lnk"
$launcherPath = Join-Path $PSScriptRoot "start-on-login.ps1"
$powershellPath = Join-Path $PSHOME "powershell.exe"

if (-not (Test-Path -LiteralPath $launcherPath)) {
    throw "Startup launcher was not found at $launcherPath."
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $powershellPath
$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcherPath`""
$shortcut.WorkingDirectory = $repoRoot
$shortcut.Description = "Start Physio Clinic Manager and open it in Chrome"
$shortcut.Save()

Write-Output "Startup shortcut installed: $shortcutPath"
