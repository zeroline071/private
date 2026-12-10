# md-reader — 将 .md / .markdown 的默认打开方式设为 Markdown Reader。
# 写入当前用户注册表 (HKCU)，通常无需管理员权限。
# 用法：右键「使用 PowerShell 运行」，或: powershell -ExecutionPolicy Bypass -File .\install-association.ps1
# 卸载：powershell -ExecutionPolicy Bypass -File .\install-association.ps1 -Uninstall

param(
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

# 本脚本所在目录 = 应用目录
$appDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$launcher = Join-Path $appDir 'launch.vbs'
if (-not (Test-Path $launcher)) {
  # 兼容：回退到旧的 bat 启动器
  $launcher = Join-Path $appDir '启动 Markdown Reader.bat'
}

$progId = 'MDReader.MarkdownFile'

if ($Uninstall) {
  Write-Host '正在移除 Markdown Reader 文件关联...'
  foreach ($ext in @('.md', '.markdown')) {
    Remove-Item -Path "HKCU:\Software\Classes\$ext" -Recurse -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -Path "HKCU:\Software\Classes\$progId" -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host '已移除。如需恢复系统默认，可右键 .md 文件 > 打开方式 > 选择其它应用。'
  exit 0
}

if (-not (Test-Path $launcher)) {
  Write-Error "未找到启动器：$launcher"
  exit 1
}

Write-Host "应用目录: $appDir"

# 1) 注册 ProgID，open 命令通过启动器传入文件路径 (%1)
$progKey = "HKCU:\Software\Classes\$progId"
New-Item -Path $progKey -Force | Out-Null
Set-ItemProperty -Path $progKey -Name '(Default)' -Value 'Markdown Document'
New-Item -Path "$progKey\DefaultIcon" -Force | Out-Null
$iconPath = Join-Path $appDir 'assets\md.ico'
if (Test-Path $iconPath) {
  Set-ItemProperty -Path "$progKey\DefaultIcon" -Name '(Default)' -Value "`"$iconPath`",0"
} else {
  Set-ItemProperty -Path "$progKey\DefaultIcon" -Name '(Default)' -Value '"%SystemRoot%\System32\shell32.dll",70'
}
New-Item -Path "$progKey\shell\open\command" -Force | Out-Null
# 用 wscript 静默运行 vbs 启动器，%1 为被双击的文件路径
$cmdValue = "`"$env:SystemRoot\System32\wscript.exe`" `"$launcher`" `"%1`""
Set-ItemProperty -Path "$progKey\shell\open\command" -Name '(Default)' -Value $cmdValue

# 2) 关联扩展名
foreach ($ext in @('.md', '.markdown')) {
  $extKey = "HKCU:\Software\Classes\$ext"
  New-Item -Path $extKey -Force | Out-Null
  Set-ItemProperty -Path $extKey -Name '(Default)' -Value $progId
  # 声明为纯文本可读文档
  Set-ItemProperty -Path $extKey -Name 'Content Type' -Value 'text/markdown' -ErrorAction SilentlyContinue
  New-Item -Path "$extKey\OpenWithProgids" -Force | Out-Null
  Set-ItemProperty -Path "$extKey\OpenWithProgids" -Name $progId -Value '' -ErrorAction SilentlyContinue
}

# 3) 刷新资源管理器 / 关联缓存，让改动立即生效
$ie4uinit = Join-Path $env:SystemRoot 'System32\ie4uinit.exe'
if (Test-Path $ie4uinit) {
  & $ie4uinit -show 2>$null | Out-Null
}
try {
  # Notify the shell that file associations changed.
  $signature = '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, int flags, System.IntPtr item1, System.IntPtr item2);'
  $type = Add-Type -MemberDefinition $signature -Name 'ShellNotify' -Namespace 'MdReader' -PassThru -ErrorAction Stop
  $type[0]::SHChangeNotify(0x08000000, 0x0, [System.IntPtr]::Zero, [System.IntPtr]::Zero) | Out-Null
} catch {
  Write-Host '(提示：如需立即生效，可注销或重启资源管理器 Explorer。)'
}

Write-Host ''
Write-Host '完成！现在双击 .md / .markdown 文件将用 Markdown Reader 打开。' -ForegroundColor Green
Write-Host "关联的可执行命令: `"$launcher`" `"%1`""
