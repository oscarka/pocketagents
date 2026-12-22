# PocketAgents — Windows Native Host Enrollment & Background Daemon Setup
# Recommended 1-line PowerShell (keeps pairing code out of URL access logs):
#   & ([scriptblock]::Create((irm "https://<your-hub>/install.ps1"))) -Code "ABCD-1234"
# Or local execution:
#   powershell -ExecutionPolicy Bypass -File .\connect-host.ps1 -Url "https://<your-hub>" -Code "ABCD-1234"

param(
  [string]$Url = "",
  [string]$Code = "",
  [string]$Name = "",
  [string]$Token = "",
  [string]$Id = "",
  [switch]$DryRun,
  [switch]$NoService,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$Script:IsFileRun = [bool]$PSCommandPath
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

# Only clear transient IDE RPC overrides at top; preserve HTTP_PROXY/HTTPS_PROXY so git clone & npm install work behind proxies
foreach ($ideVar in @(
  "RPC_PROXY_DEST_OVERRIDE", "RPC_PROXY_HEADER_AS_EXTENSION",
  "ANTIGRAVITY_LS_ADDRESS", "ANTIGRAVITY_CSRF_TOKEN"
)) {
  Remove-Item "Env:$ideVar" -ErrorAction SilentlyContinue
}

function Fail-Setup([string]$Message, [int]$ExitCode = 1) {
  Write-Host "❌ $Message" -ForegroundColor Red
  if ($Script:IsFileRun) {
    exit $ExitCode
  }
  $global:LASTEXITCODE = $ExitCode
  throw $Message
}

# Dynamically injected by GET /install.ps1 (never hardcode private Hub URLs in source)
$DEFAULT_HUB_URL = ""
$DEFAULT_JOIN_CODE = ""

$DshDir = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE ".dsh" }
if (-not (Test-Path $DshDir)) {
  New-Item -ItemType Directory -Path $DshDir -Force | Out-Null
}
$EnvFile = Join-Path $DshDir "feishu.env"
$PidFile = Join-Path $DshDir "hub-daemon.pid"
$LogFile = Join-Path $DshDir "hub-daemon.log"
$VbsLauncher = Join-Path $DshDir "start-pocketagents-daemon.vbs"
$CmdLauncher = Join-Path $DshDir "start-pocketagents-daemon.cmd"
$TaskName = "PocketAgentsHostDaemon"
$StartupShortcut = Join-Path ([Environment]::GetFolderPath("Startup")) "PocketAgentsHostDaemon.vbs"

function Strip-Newlines([string]$s) {
  if ($null -eq $s) { return "" }
  return ($s -replace "[\r\n]", "").Trim()
}

function Escape-CmdLiteral([string]$s) {
  if ($null -eq $s) { return "" }
  return ((Strip-Newlines $s) -replace "%", "%%")
}

function Protect-PrivateFile([string]$Path) {
  try {
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    & icacls $Path /inheritance:r /grant:r "${currentUser}:(R,W)" | Out-Null
  } catch {}
}

function Stop-ExistingPocketAgentsDaemon {
  if (Test-Path $PidFile) {
    try {
      $oldPid = [int]((Get-Content $PidFile -Raw -ErrorAction SilentlyContinue).Trim())
      if ($oldPid -gt 0) {
        Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
      }
    } catch {}
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  }
  try {
    $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      $_.CommandLine -and $_.CommandLine -match "dsh-feishu[\\/]daemon\.mjs"
    }
    foreach ($p in $procs) {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
  } catch {}
}

if ($Uninstall) {
  Write-Host "🛑 正在停止并卸载 PocketAgents Windows 后台守护服务..."
  Stop-ExistingPocketAgentsDaemon
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue } catch {}
  try { & schtasks /Delete /TN $TaskName /F 2>$null | Out-Null } catch {}
  Remove-Item $StartupShortcut -Force -ErrorAction SilentlyContinue
  Remove-Item $VbsLauncher -Force -ErrorAction SilentlyContinue
  Remove-Item $CmdLauncher -Force -ErrorAction SilentlyContinue
  Write-Host "✅ 已停止后台服务并清理开机自启项（保留配置文件 $EnvFile）。"
  return
}

# Read existing feishu.env preserving ALL existing custom lines and keys
$Existing = @{}
$ExistingLines = New-Object System.Collections.Generic.List[string]
if (Test-Path $EnvFile) {
  foreach ($rawLine in (Get-Content $EnvFile -Encoding UTF8 -ErrorAction SilentlyContinue)) {
    $ExistingLines.Add($rawLine)
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith("#")) { continue }
    if ($line -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim()
      if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
        $v = $v.Substring(1, $v.Length - 2)
      }
      $Existing[$k] = $v
    }
  }
}

$DefaultHostName = if ($env:COMPUTERNAME) { $env:COMPUTERNAME } else { [System.Net.Dns]::GetHostName() }
$HostName = Strip-Newlines $(
  if ($Name) { $Name }
  elseif ($env:FEISHU_HOST_NAME) { $env:FEISHU_HOST_NAME }
  elseif ($Existing["FEISHU_HOST_NAME"]) { $Existing["FEISHU_HOST_NAME"] }
  else { $DefaultHostName }
)

$RawHostId = Strip-Newlines $(
  if ($Id) { $Id }
  elseif ($env:FEISHU_HOST_ID) { $env:FEISHU_HOST_ID }
  elseif ($Existing["FEISHU_HOST_ID"]) { $Existing["FEISHU_HOST_ID"] }
  else { $DefaultHostName }
)
$HostId = (($RawHostId.ToLower() -replace '\s+', '-') -replace '[^a-z0-9_-]', '')
if (-not $HostId) {
  $HostId = "win-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
}

$HubUrl = (Strip-Newlines $(
  if ($Url) { $Url }
  elseif ($env:FEISHU_HUB_URL) { $env:FEISHU_HUB_URL }
  elseif ($DEFAULT_HUB_URL) { $DEFAULT_HUB_URL }
  elseif ($Existing["FEISHU_HUB_URL"]) { $Existing["FEISHU_HUB_URL"] }
  else { "" }
)).TrimEnd("/")

if (-not $HubUrl) {
  Write-Host "   请打开总控台网页 →「添加电脑」→ 切换到「Windows (PowerShell)」复制一键安装命令。"
  Fail-Setup "未指定总控台地址 (FEISHU_HUB_URL)。"
}

$JoinCode = Strip-Newlines $(
  if ($Code) { $Code }
  elseif ($env:FEISHU_JOIN_CODE) { $env:FEISHU_JOIN_CODE }
  elseif ($DEFAULT_JOIN_CODE) { $DEFAULT_JOIN_CODE }
  else { "" }
)

$HubToken = Strip-Newlines $(
  if ($Token) { $Token }
  elseif ($env:FEISHU_HUB_TOKEN) { $env:FEISHU_HUB_TOKEN }
  elseif ($Existing["FEISHU_HUB_TOKEN"]) { $Existing["FEISHU_HUB_TOKEN"] }
  else { "" }
)

if ($JoinCode) {
  Write-Host "🔗 正在使用配对码 ($JoinCode) 将【$HostName】接入总控台 $HubUrl ..."
  $archStr = if ($env:PROCESSOR_ARCHITECTURE) { $env:PROCESSOR_ARCHITECTURE } else { "x64" }
  $joinPayload = @{
    code = $JoinCode
    hostId = $HostId
    hostName = $HostName
    platform = "win32"
    arch = $archStr
  } | ConvertTo-Json -Compress

  try {
    $joinResp = Invoke-RestMethod -Uri "$HubUrl/api/hosts/join" -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($joinPayload)) -TimeoutSec 20
  } catch {
    Fail-Setup "配对码接入失败：$($_.Exception.Message)"
  }

  $extracted = Strip-Newlines ([string]$joinResp.hostToken)
  if (-not $extracted -or ($extracted -notmatch '^hst_[0-9a-f]{48}$')) {
    $errDetail = if ($joinResp.error) { $joinResp.error } else { "返回凭证格式异常" }
    Fail-Setup "配对码接入失败：$errDetail"
  }
  $HubToken = $extracted
  Write-Host "✅ 配对成功！已获取本机专属独立凭证 ($($HubToken.Substring(0, 10))...)" -ForegroundColor Green
}

if (-not $HubToken) {
  Write-Host "   推荐用法: powershell -ExecutionPolicy Bypass -File .\connect-host.ps1 -Url $HubUrl -Code 网页上的配对码"
  Fail-Setup "未提供配对码 (-Code) 或访问凭证 (-Token)。"
}

# Detect installed AI coding harnesses on Windows
$Detected = New-Object System.Collections.Generic.List[string]
$DshCandidates = @(
  (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"),
  (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.exe"),
  (Join-Path $env:PROGRAMFILES "DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"),
  (Join-Path $env:PROGRAMFILES "DeepSeek Harness\resources\runtime\cli\bin\dsh.exe")
)
if ((Get-Command dsh -ErrorAction SilentlyContinue) -or ($DshCandidates | Where-Object { $_ -and (Test-Path $_) })) {
  $Detected.Add("DSH")
}
if ((Test-Path (Join-Path $env:USERPROFILE ".gemini\antigravity")) -or (Get-Command agy -ErrorAction SilentlyContinue)) {
  $Detected.Add("Antigravity IDE")
}
if ((Get-Command codex -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $env:USERPROFILE ".codex"))) {
  $Detected.Add("Codex")
}
if ((Get-Command workbuddy -ErrorAction SilentlyContinue) -or (Get-Command codebuddy -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $env:USERPROFILE ".workbuddy"))) {
  $Detected.Add("WorkBuddy")
}
if ((Get-Command claude -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $env:USERPROFILE ".claude"))) {
  $Detected.Add("Claude Code")
}

$EnabledHarnesses = if ($env:FEISHU_ENABLED_HARNESSES) {
  $env:FEISHU_ENABLED_HARNESSES
} elseif ($Existing["FEISHU_ENABLED_HARNESSES"]) {
  $Existing["FEISHU_ENABLED_HARNESSES"]
} else {
  "dsh,antigravity-ide,codex,workbuddy,claude,doubao"
}

# Merge updates in-place so ALL unrelated custom keys (e.g. FEISHU_APP_ID, FEISHU_CODEX_HOME, FEISHU_EXTRA_MEDIA_DIRS) stay intact
$Updates = [ordered]@{
  "FEISHU_HOST_ID" = $HostId
  "FEISHU_HOST_NAME" = $HostName
  "FEISHU_HUB_URL" = $HubUrl
  "FEISHU_HUB_TOKEN" = $HubToken
  "FEISHU_ENABLED_HARNESSES" = $EnabledHarnesses
}
if ($env:FEISHU_APP_ID) { $Updates["FEISHU_APP_ID"] = Strip-Newlines $env:FEISHU_APP_ID }
if ($env:FEISHU_APP_SECRET) { $Updates["FEISHU_APP_SECRET"] = Strip-Newlines $env:FEISHU_APP_SECRET }
if ($env:FEISHU_ALLOWED_OPEN_IDS) { $Updates["FEISHU_ALLOWED_OPEN_IDS"] = Strip-Newlines $env:FEISHU_ALLOWED_OPEN_IDS }

$MergedLines = New-Object System.Collections.Generic.List[string]
$WrittenKeys = New-Object 'System.Collections.Generic.HashSet[string]'
foreach ($origLine in $ExistingLines) {
  if ($origLine.Trim() -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=') {
    $keyName = $Matches[1]
    if ($Updates.Contains($keyName)) {
      if ($WrittenKeys.Add($keyName)) {
        $MergedLines.Add("$keyName=$($Updates[$keyName])")
      }
      continue
    }
  }
  $MergedLines.Add($origLine)
}
foreach ($keyName in $Updates.Keys) {
  if ($WrittenKeys.Add($keyName)) {
    $MergedLines.Add("$keyName=$($Updates[$keyName])")
  }
}
$EnvContent = ($MergedLines -join "`n").TrimEnd("`r", "`n")
[System.IO.File]::WriteAllText($EnvFile, "$EnvContent`n", (New-Object System.Text.UTF8Encoding($false)))
Protect-PrivateFile $EnvFile

Write-Host "✅ 已安全写入本机私密配置：$EnvFile" -ForegroundColor Green
Write-Host "   - 电脑名称：$HostName ($HostId)"
Write-Host "   - 总控中心：$HubUrl"
if ($Detected.Count -gt 0) {
  Write-Host "   - 检测工具：$($Detected -join ' · ')"
} else {
  Write-Host "   - 检测工具：暂未发现活跃工具（启动 DSH / Claude Code / Codex 后将自动同步）"
}

if ($DryRun) {
  Write-Host "✅ [DryRun] 配置与检测已完成。"
  return
}

# Locate or clone PocketAgents client code into %USERPROFILE%\.dsh\remotecontrol
$ScriptDir = if ($env:DSH_CLIENT_DIR) { $env:DSH_CLIENT_DIR } else { "" }
if (-not $ScriptDir -and $PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "dsh-feishu\daemon.mjs"))) {
  $ScriptDir = $PSScriptRoot
}
if (-not $ScriptDir) {
  foreach ($cand in @(
    (Join-Path $env:USERPROFILE "pocketagents"),
    (Join-Path $env:USERPROFILE "pocketagent"),
    (Join-Path $env:USERPROFILE "deepseekharness-remote")
  )) {
    if (Test-Path (Join-Path $cand "dsh-feishu\daemon.mjs")) {
      $ScriptDir = $cand
      Write-Host "📦 检测到本地客户端目录，直接复用：$ScriptDir"
      break
    }
  }
}
if (-not $ScriptDir) {
  $RepoDir = Join-Path $DshDir "remotecontrol"
  $RepoUrl = if ($env:DSH_REPO_URL) { $env:DSH_REPO_URL } else { "https://github.com/oscarka/pocketagents.git" }
  $GitCmd = Get-Command git -ErrorAction SilentlyContinue
  if (-not $GitCmd) {
    Fail-Setup "未找到 git，请先安装 Git for Windows 或运行 winget install Git.Git"
  }
  if (Test-Path (Join-Path $RepoDir ".git")) {
    Write-Host "📦 正在更新本地客户端仓库 ($RepoDir)..."
    & git -C $RepoDir pull --ff-only origin main
    if ($LASTEXITCODE -ne 0) {
      Write-Host "⚠️ git pull 未更新（exit $LASTEXITCODE），继续使用现有本地代码..." -ForegroundColor Yellow
    }
  } else {
    Write-Host "📦 正在下载客户端代码到 $RepoDir ..."
    if (Test-Path $RepoDir) { Remove-Item $RepoDir -Recurse -Force }
    & git clone --depth 1 $RepoUrl $RepoDir
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $RepoDir "dsh-feishu\daemon.mjs"))) {
      Fail-Setup "下载 PocketAgents 代码失败（git clone exit $LASTEXITCODE）。请检查网络或代理设置后重试。"
    }
  }
  $ScriptDir = $RepoDir
}

# Install optional Feishu SDK if missing so `npx pocketagents feishu bootstrap` works immediately on this host
$LarkSdkDir = Join-Path $ScriptDir "node_modules\@larksuiteoapi\node-sdk"
if (-not (Test-Path $LarkSdkDir)) {
  $NpmCmd = Get-Command npm -ErrorAction SilentlyContinue
  if ($NpmCmd) {
    Write-Host "📦 正在安装飞书双向通道依赖 (@larksuiteoapi/node-sdk)..."
    try {
      & $NpmCmd.Source --prefix $ScriptDir install --no-save --omit=dev --no-audit --no-fund @larksuiteoapi/node-sdk 2>$null | Out-Null
    } catch {}
  }
}

# Detect Node.js runtime (system node.exe first, then DeepSeek Harness Electron runtime fallback)
$NodeBin = ""
$UseElectronNode = $false
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($NodeCmd -and $NodeCmd.Source) {
  $NodeBin = $NodeCmd.Source
}
if (-not $NodeBin) {
  foreach ($nodeCand in @(
    (Join-Path $env:ProgramFiles "nodejs\node.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe"),
    (Join-Path $env:USERPROFILE ".volta\bin\node.exe"),
    (Join-Path $env:APPDATA "nvm\current\node.exe")
  )) {
    if ($nodeCand -and (Test-Path $nodeCand)) {
      $NodeBin = $nodeCand
      break
    }
  }
}
if (-not $NodeBin) {
  foreach ($electronCand in @(
    (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\DeepSeek Harness.exe"),
    (Join-Path $env:PROGRAMFILES "DeepSeek Harness\DeepSeek Harness.exe")
  )) {
    if ($electronCand -and (Test-Path $electronCand)) {
      $NodeBin = $electronCand
      $UseElectronNode = $true
      Write-Host "🚀 使用 DeepSeek Harness 内置 Node.js 运行时：$NodeBin"
      break
    }
  }
}
if (-not $NodeBin) {
  Fail-Setup "未找到 Node.js 或 DeepSeek Harness 桌面端。请先安装 Node.js (>=20)：winget install OpenJS.NodeJS.LTS"
}

# Register DSH Desktop bidirectional bridge (uses NTFS junction on Windows — zero Admin required)
$RegScript = Join-Path $ScriptDir "scripts\register-dsh-desktop-bridge.mjs"
$PluginDir = Join-Path $ScriptDir "dsh-feishu"
if (-not $NoService -and (Test-Path $RegScript)) {
  try {
    if ($UseElectronNode) { $env:ELECTRON_RUN_AS_NODE = "1" }
    & $NodeBin $RegScript --dsh-home $DshDir --plugin-dir $PluginDir
  } catch {
    Write-Host "⚠️ 注册 DSH 桌面审批桥接时提示：$($_.Exception.Message)" -ForegroundColor Yellow
  } finally {
    if ($UseElectronNode) { Remove-Item "Env:ELECTRON_RUN_AS_NODE" -ErrorAction SilentlyContinue }
  }
}

$DaemonScript = Join-Path $ScriptDir "dsh-feishu\daemon.mjs"
if (-not $NoService) {
  Stop-ExistingPocketAgentsDaemon
  Start-Sleep -Milliseconds 400
}

# Clear stale FEISHU_* overrides in current shell before validating feishu.env
foreach ($staleVar in @("FEISHU_HUB_URL", "FEISHU_HUB_TOKEN", "FEISHU_HOST_ID", "FEISHU_HOST_NAME")) {
  Remove-Item "Env:$staleVar" -ErrorAction SilentlyContinue
}

# Verify one-shot sync before backgrounding (must succeed before reporting victory)
Write-Host "🔄 正在验证与总控台的首次状态同步..."
$SavedProxyVars = @{}
foreach ($pVar in @("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy")) {
  $curVal = [Environment]::GetEnvironmentVariable($pVar, "Process")
  if ($null -ne $curVal) {
    $SavedProxyVars[$pVar] = $curVal
    Remove-Item "Env:$pVar" -ErrorAction SilentlyContinue
  }
}
try {
  if ($UseElectronNode) { $env:ELECTRON_RUN_AS_NODE = "1" }
  & $NodeBin $DaemonScript --once
  $onceExit = $LASTEXITCODE
} finally {
  if ($UseElectronNode) { Remove-Item "Env:ELECTRON_RUN_AS_NODE" -ErrorAction SilentlyContinue }
  foreach ($kv in $SavedProxyVars.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($kv.Key, $kv.Value, "Process")
  }
}
if ($onceExit -ne 0) {
  Fail-Setup "首次连接总控台失败 (exit $onceExit)，请检查上方日志与网络连通性。" $onceExit
}

if ($NoService) {
  Write-Host ""
  Write-Host "🎉 接入与首次同步完成！（NoService 模式）" -ForegroundColor Green
  return
}

# Build silent Windows background launcher (safe quoting + escaped % + UTF-16LE BOM for VBS Chinese paths)
$SafeDshDir = Escape-CmdLiteral $DshDir
$SafeScriptDir = Escape-CmdLiteral $ScriptDir
$SafeNodeBin = Escape-CmdLiteral $NodeBin
$SafeDaemonScript = Escape-CmdLiteral $DaemonScript
$SafeLogFile = Escape-CmdLiteral $LogFile
$ElectronEnvLine = if ($UseElectronNode) { 'set "ELECTRON_RUN_AS_NODE=1"' } else { "" }
$CmdLines = @(
  "@echo off",
  "chcp 65001 >nul",
  $ElectronEnvLine,
  "set `"DSH_HOME=$SafeDshDir`"",
  "cd /d `"$SafeScriptDir`"",
  "`"$SafeNodeBin`" `"$SafeDaemonScript`" --replace >> `"$SafeLogFile`" 2>&1"
) | Where-Object { $_ -ne "" }
$CmdContent = $CmdLines -join "`r`n"
[System.IO.File]::WriteAllText($CmdLauncher, "$CmdContent`r`n", (New-Object System.Text.UTF8Encoding($false)))

# VBS MUST be written in UTF-16LE with BOM so wscript.exe handles Chinese Windows usernames cleanly
$SafeVbsCmd = $CmdLauncher -replace '"', '""'
$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$SafeVbsCmd""", 0, False
"@
[System.IO.File]::WriteAllText($VbsLauncher, $VbsContent, [System.Text.Encoding]::Unicode)

# Register login auto-start: prefer Register-ScheduledTask (native space/Unicode-safe, scoped to current non-admin user), fallback to Startup folder
$AutoStartMode = "Startup 文件夹"
$TaskRegistered = $false
try {
  if (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue) {
    $CurrentTaskUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$VbsLauncher`""
    $trigger = if ($CurrentTaskUser) {
      New-ScheduledTaskTrigger -AtLogOn -User $CurrentTaskUser
    } else {
      New-ScheduledTaskTrigger -AtLogOn
    }
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    if ($CurrentTaskUser) {
      $principal = New-ScheduledTaskPrincipal -UserId $CurrentTaskUser -LogonType Interactive -RunLevel Limited
      Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force -ErrorAction Stop | Out-Null
    } else {
      Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force -ErrorAction Stop | Out-Null
    }
    $TaskRegistered = $true
    $AutoStartMode = "Windows 计划任务 ($TaskName)"
  }
} catch {}

if (-not $TaskRegistered) {
  Copy-Item $VbsLauncher $StartupShortcut -Force
}

# Launch daemon in background immediately without holding this PowerShell window open
Start-Process -FilePath "wscript.exe" -ArgumentList "`"$VbsLauncher`"" -WindowStyle Hidden
Start-Sleep -Milliseconds 1000

Write-Host ""
Write-Host "🎉 Windows 接入成功！后台守护服务已静默常驻（开机自启：$AutoStartMode）" -ForegroundColor Green
Write-Host "   📄 运行日志：$LogFile"
Write-Host "   🛑 如需停止/卸载：powershell -ExecutionPolicy Bypass -File .\connect-host.ps1 -Uninstall"
Write-Host "   👉 打开总控台网页 ($HubUrl) 即可看到【$HostName】在线，点「📱 手机扫码登录」用华为相机/浏览器扫码即可！"
if ($HubUrl -match '^http://(192\.168\.|10\.|172\.)') {
  Write-Host "   ⚠️ 提示：你接入的是局域网 http:// 地址，若华为手机连不上请检查 Windows 防火墙是否放行 Node.js，且手机网页语音/推送需要升级为 Railway 固定 https:// 公网。" -ForegroundColor Yellow
}
