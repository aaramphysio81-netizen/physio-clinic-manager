$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$appDataRoot = Join-Path $env:LOCALAPPDATA "PhysioClinicManager"
$logPath = Join-Path $appDataRoot "startup.log"
$serverOutputPath = Join-Path $appDataRoot "server.log"
$serverErrorPath = Join-Path $appDataRoot "server-error.log"
$webPort = 3000
$apiPort = 3001

New-Item -ItemType Directory -Path $appDataRoot -Force | Out-Null

function Find-Chrome {
    $candidates = @(
        (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
        (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe"),
        (Get-Command chrome.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
    )

    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return $candidate
        }
    }

    throw "Google Chrome was not found. Install Chrome before starting the app."
}

function Test-AppEndpoint {
    param(
        [string]$Uri,
        [string]$ExpectedContent
    )

    try {
        $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 2
        return $response.StatusCode -eq 200 -and $response.Content -match $ExpectedContent
    } catch {
        return $false
    }
}

try {
    $webUrl = "http://localhost:$webPort"
    $apiHealthUrl = "http://localhost:$apiPort/api/health"
    $webReady = Test-AppEndpoint -Uri $webUrl -ExpectedContent '<div id="root">'
    $apiReady = Test-AppEndpoint -Uri $apiHealthUrl -ExpectedContent '"ok"\s*:\s*true'

    if (-not ($webReady -and $apiReady)) {
        if ($webReady -or $apiReady) {
            throw "Only one app port is available; refusing to start a duplicate or partial instance."
        }

        if (-not (Test-Path -LiteralPath (Join-Path $repoRoot "node_modules"))) {
            throw "Dependencies are not installed in $repoRoot."
        }

        $env:PORT = "$webPort"
        $env:API_PORT = "$apiPort"
        $tsxPath = Join-Path $repoRoot "node_modules\.bin\tsx.cmd"
        $vitePath = Join-Path $repoRoot "node_modules\.bin\vite.cmd"
        if (-not (Test-Path -LiteralPath $tsxPath)) {
            throw "The local tsx executable was not found."
        }
        if (-not (Test-Path -LiteralPath $vitePath)) {
            throw "The local Vite executable was not found."
        }

        Start-Process -FilePath $env:ComSpec `
            -ArgumentList "/d /c call `"$tsxPath`" server\_core\index.ts" `
            -WorkingDirectory $repoRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $serverOutputPath `
            -RedirectStandardError $serverErrorPath

        Start-Process -FilePath $env:ComSpec `
            -ArgumentList "/d /c call `"$vitePath`" --host" `
            -WorkingDirectory $repoRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $serverOutputPath `
            -RedirectStandardError $serverErrorPath

        $deadline = (Get-Date).AddSeconds(120)
        while ((Get-Date) -lt $deadline) {
            $webReady = Test-AppEndpoint -Uri $webUrl -ExpectedContent '<div id="root">'
            $apiReady = Test-AppEndpoint -Uri $apiHealthUrl -ExpectedContent '"ok"\s*:\s*true'
            if ($webReady -and $apiReady) {
                break
            }
            Start-Sleep -Seconds 2
        }

        if (-not ($webReady -and $apiReady)) {
            throw "The app did not start on ports $webPort and $apiPort within 120 seconds."
        }
    }

    $chromePath = Find-Chrome
    Start-Process -FilePath $chromePath -ArgumentList @("--new-window", $webUrl)
    Add-Content -LiteralPath $logPath -Value "$(Get-Date -Format s) App opened at $webUrl"
} catch {
    Add-Content -LiteralPath $logPath -Value "$(Get-Date -Format s) ERROR: $($_.Exception.Message)"
    exit 1
}
