[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Url,

    [Parameter(Mandatory = $true)]
    [string]$Token,

    [string]$Labels = "",

    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "ConduitAgent"),

    [switch]$Foreground
)

$ErrorActionPreference = "Stop"
$NodeVersion = "v22.14.0"
$BaseUrl = $Url.TrimEnd("/")

if ([string]::IsNullOrWhiteSpace($BaseUrl) -or [string]::IsNullOrWhiteSpace($Token)) {
    throw "Both -Url and -Token parameters are required."
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir "workspaces") | Out-Null

# Restrict directory ACL permissions to the active Windows account so stored tokens are not readable by other local users.
# Fails silently only on filesystems without NTFS ACL support.
try {
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    icacls $InstallDir /inheritance:r /grant:r "${currentUser}:(OI)(CI)F" | Out-Null
} catch {
}

# Reuse an existing Node 18+ runtime or download portable Node.js for Windows x64/arm64 into InstallDir\node.
# Allows Windows hosts to register and execute builds with zero manual runtime installation.
function Resolve-NodeBinary {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { $cmd = Get-Command node -ErrorAction SilentlyContinue }
    if ($cmd) {
        try {
            $major = [int](& $cmd.Source -p "process.versions.node.split('.')[0]")
            if ($major -ge 18) { return $cmd.Source }
        } catch {
        }
    }

    $localNode = Join-Path $InstallDir "node\node.exe"
    if (Test-Path $localNode) {
        try {
            $major = [int](& $localNode -p "process.versions.node.split('.')[0]")
            if ($major -ge 18) { return $localNode }
        } catch {
        }
    }

    $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
    $nodeArch = if ($arch -eq "arm64") { "arm64" } else { "x64" }
    $zipName = "node-$NodeVersion-win-$nodeArch"
    $zipUrl = "https://nodejs.org/dist/$NodeVersion/$zipName.zip"
    $zipPath = Join-Path $InstallDir "node-runtime.zip"
    $extractRoot = Join-Path $InstallDir "node-extract"

    Write-Host "Node.js 18+ not found; downloading portable Node $NodeVersion ($nodeArch)..."
    Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zipPath
    if (Test-Path $extractRoot) { Remove-Item -Recurse -Force $extractRoot }
    Expand-Archive -Path $zipPath -DestinationPath $extractRoot -Force
    $nodeTarget = Join-Path $InstallDir "node"
    if (Test-Path $nodeTarget) { Remove-Item -Recurse -Force $nodeTarget }
    Move-Item -Path (Join-Path $extractRoot $zipName) -Destination $nodeTarget
    Remove-Item -Recurse -Force $extractRoot
    Remove-Item -Force $zipPath
    return $localNode
}

$NodeBin = Resolve-NodeBinary
$AgentScript = Join-Path $InstallDir "agent.mjs"
Write-Host "Downloading Conduit agent runtime from $BaseUrl..."
Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/api/agent-runtime/agent.mjs" -OutFile $AgentScript

function Escape-PsSingleQuote([string]$value) {
    return ($value -replace "'", "''")
}

# Persist environment settings and a standalone PowerShell runner launcher inside the restricted InstallDir.
# Keeps credentials isolated from machine-wide environment variables while supporting background scheduled starts.
$EnvFile = Join-Path $InstallDir "agent.env.ps1"
$WorkDir = Join-Path $InstallDir "workspaces"
@(
    "`$env:CONDUIT_URL = '$(Escape-PsSingleQuote $BaseUrl)'"
    "`$env:CONDUIT_AGENT_TOKEN = '$(Escape-PsSingleQuote $Token)'"
    "`$env:CONDUIT_AGENT_LABELS = '$(Escape-PsSingleQuote $Labels)'"
    "`$env:CONDUIT_WORK_DIR = '$(Escape-PsSingleQuote $WorkDir)'"
) | Set-Content -Encoding UTF8 -Path $EnvFile

$RunScript = Join-Path $InstallDir "run.ps1"
@(
    "`$ErrorActionPreference = 'Stop'"
    ". '$EnvFile'"
    "& '$NodeBin' '$AgentScript'"
) | Set-Content -Encoding UTF8 -Path $RunScript

if ($Foreground) {
    Write-Host "Starting Conduit Agent in foreground..."
    & $RunScript
    exit $LASTEXITCODE
}

# Register a current-user logon Scheduled Task so the Windows runner restarts automatically without admin rights.
# Falls back to a hidden background PowerShell process when Scheduled Task registration is restricted by policy.
try {
    $taskName = "ConduitAgent"
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$RunScript`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    Write-Host "Conduit Agent installed and started as Scheduled Task '$taskName'."
} catch {
    Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$RunScript`""
    Write-Host "Conduit Agent started in background PowerShell process."
}
