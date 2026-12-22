# PocketAgents — Windows Native Host Enrollment & Background Daemon Setup
# Usage (1-line PowerShell from Control Hub):
#   irm "https://<your-hub>/install.ps1?code=ABCD-1234" | iex
# Or local execution:
#   .\connect-host.ps1 -Url "https://<your-hub>" -Code "ABCD-1234"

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
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

# Clear transient sandbox/IDE proxy variables so the daemon connects directly to Hub & local harnesses
foreach ($proxyVar in @(
  "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy",
  "ALL_PROXY", "all_proxy", "RPC_PROXY_DEST_OVERRIDE",
  "RPC_PROXY_HEADER_AS_EXTENSION", "ANTIGRAVITY_LS_ADDRESS", "ANTIGRAVITY_CSRF_TOKEN"
)) {
  Remove-Item "Env:$proxyVar" -ErrorAction SilentlyContinue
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
  try { & schtasks /Delete /TN $TaskName /F 2>$null | Out-Null } catch {}
  Remove-Item $StartupShortcut -Force -ErrorAction SilentlyContinue
  Remove-Item $VbsLauncher -Force -ErrorAction SilentlyContinue
  Remove-Item $CmdLauncher -Force -ErrorAction SilentlyContinue
  Write-Host "✅ 已停止后台服务并清理开机自启项（保留配置文件 $EnvFile）。"
  return
}

# Read existing feishu.env values so Feishu Bot & custom settings are preserved
$Existing = @{}
if (Test-Path $EnvFile) {
  foreach ($rawLine in (Get-Content $EnvFile -Encoding UTF8 -ErrorAction SilentlyContinue)) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith("#")) { continue }
    if ($line -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim()
      if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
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
  Write-Host "❌ 未指定总控台地址 (FEISHU_HUB_URL)。" -ForegroundColor Red
  Write-Host "   请打开总控台网页 →「添加电脑」→ 切换到「Windows (PowerShell)」复制一键安装命令。"
  return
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
    Write-Host "❌ 配对码接入失败：$($_.Exception.Message)" -ForegroundColor Red
    return
  }

  $extracted = Strip-Newlines ([string]$joinResp.hostToken)
  if (-not $extracted -or ($extracted -notmatch '^hst_[0-9a-f]{48}$')) {
    $errDetail = if ($joinResp.error) { $joinResp.error } else { "返回凭证格式异常" }
    Write-Host "❌ 配对码接入失败：$errDetail" -ForegroundColor Red
    return
  }
  $HubToken = $extracted
  Write-Host "✅ 配对成功！已获取本机专属独立凭证 ($($HubToken.Substring(0, 10))...)" -ForegroundColor Green
}

if (-not $HubToken) {
  Write-Host "❌ 未提供配对码 (-Code) 或访问凭证 (-Token)。" -ForegroundColor Red
  Write-Host "   推荐用法: .\connect-host.ps1 -Url $HubUrl -Code 网页上的配对码"
  return
}

# Detect installed AI coding harnesses on Windows
$Detected = New-Object System.Collections.Generic.List[string]
$HasDsh = $false
$DshCandidates = @(
  (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"),
  (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.exe"),
  (Join-Path $env:PROGRAMFILES "DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"),
  (Join-Path $env:PROGRAMFILES "DeepSeek Harness\resources\runtime\cli\bin\dsh.exe")
)
if ((Get-Command dsh -ErrorAction SilentlyContinue) -or ($DshCandidates | Where-Object { $_ -and (Test-Path $_) })) {
  $HasDsh = $true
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

$AppIdVal = if ($env:FEISHU_APP_ID) { $env:FEISHU_APP_ID } else { [string]$Existing["FEISHU_APP_ID"] }
$AppSecretVal = if ($env:FEISHU_APP_SECRET) { $env:FEISHU_APP_SECRET } else { [string]$Existing["FEISHU_APP_SECRET"] }
$OpenIdsVal = if ($env:FEISHU_ALLOWED_OPEN_IDS) { $env:FEISHU_ALLOWED_OPEN_IDS } else { [string]$Existing["FEISHU_ALLOWED_OPEN_IDS"] }

$EnvContent = @(
  "FEISHU_HOST_ID=$HostId",
  "FEISHU_HOST_NAME=$HostName",
  "FEISHU_HUB_URL=$HubUrl",
  "FEISHU_HUB_TOKEN=$HubToken",
  "FEISHU_APP_ID=$AppIdVal",
  "FEISHU_APP_SECRET=$AppSecretVal",
  "FEISHU_ALLOWED_OPEN_IDS=$OpenIdsVal",
  "FEISHU_ENABLED_HARNESSES=$EnabledHarnesses"
) -join "`n"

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
    Write-Host "❌ 未找到 git，请先安装 Git for Windows 或运行 winget install Git.Git" -ForegroundColor Red
    return
  }
  if (Test-Path (Join-Path $RepoDir ".git")) {
    Write-Host "📦 正在更新本地客户端仓库 ($RepoDir)..."
    & git -C $RepoDir pull --ff-only origin main 2>$null | Out-Null
  } else {
    Write-Host "📦 正在下载客户端代码到 $RepoDir ..."
    if (Test-Path $RepoDir) { Remove-Item $RepoDir -Recurse -Force }
    & git clone --depth 1 $RepoUrl $RepoDir
  }
  $ScriptDir = $RepoDir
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
  Write-Host "❌ 未找到 Node.js 或 DeepSeek Harness 桌面端。请先安装 Node.js (>=20)：winget install OpenJS.NodeJS.LTS" -ForegroundColor Red
  return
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

# Verify one-shot sync before backgrounding
Write-Host "🔄 正在验证与总控台的首次状态同步..."
try {
  if ($UseElectronNode) { $env:ELECTRON_RUN_AS_NODE = "1" }
  & $NodeBin $DaemonScript --once
} finally {
  if ($UseElectronNode) { Remove-Item "Env:ELECTRON_RUN_AS_NODE" -ErrorAction SilentlyContinue }
}

if ($NoService) {
  Write-Host ""
  Write-Host "🎉 接入与首次同步完成！（NoService 模式）" -ForegroundColor Green
  return
}

# Build silent Windows background launcher (no black console window flashing on login)
$ElectronEnvLine = if ($UseElectronNode) { "set ELECTRON_RUN_AS_NODE=1" } else { "" }
$CmdContent = @(
  "@echo off",
  "chcp 65001 >nul",
  $ElectronEnvLine,
  "set DSH_HOME=$DshDir",
  "cd /d `"$ScriptDir`"",
  "`"$NodeBin`" `"$DaemonScript`" --replace >> `"$LogFile`" 2>&1"
) -join "`r`n"
[System.IO.File]::WriteAllText($CmdLauncher, "$CmdContent`r`n", (New-Object System.Text.UTF8Encoding($false)))

$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$CmdLauncher""", 0, False
"@
[System.IO.File]::WriteAllText($VbsLauncher, $VbsContent, (New-Object System.Text.UTF8Encoding($false)))

# Register login auto-start (try Task Scheduler with LIMITED privileges first; fallback to user Startup folder)
$AutoStartMode = "Startup 文件夹"
try {
  & schtasks /Create /TN $TaskName /TR "wscript.exe `"$VbsLauncher`"" /SC ONLOGON /RL LIMITED /F 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) {
    $AutoStartMode = "Windows 计划任务 ($TaskName)"
  } else {
    Copy-Item $VbsLauncher $StartupShortcut -Force
  }
} catch {
  Copy-Item $VbsLauncher $StartupShortcut -Force
}

# Launch daemon in background immediately without holding this PowerShell window open
Start-Process -FilePath "wscript.exe" -ArgumentList "`"$VbsLauncher`"" -WindowStyle Hidden
Start-Sleep -Milliseconds 1000

Write-Host ""
Write-Host "🎉 Windows 接入成功！后台守护服务已静默常驻（开机自启：$AutoStartMode）" -ForegroundColor Green
Write-Host "   📄 运行日志：$LogFile"
Write-Host "   🛑 如需停止/卸载：在终端运行 .\connect-host.ps1 -Uninstall"
Write-Host "   👉 打开总控台网页 ($HubUrl) 即可看到【$HostName】在线，点「📱 手机扫码登录」用华为相机/浏览器扫码即可！"
if ($HubUrl -match '^http://(192\.168\.|10\.|172\.)') {
  Write-Host "   ⚠️ 提示：你接入的是局域网 http:// 地址，若华为手机连不上请检查 Windows 防火墙是否放行 Node.js，且手机网页语音/推送需要升级为 Railway 固定 https:// 公网。" -ForegroundColor Yellow
}
