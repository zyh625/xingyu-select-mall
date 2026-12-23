# 星屿严选（Xingyu Select）本机交互式 VPS 部署脚本
# 严格遵循 VPS-服务器现状与项目总览.md 安全底线：
#   - 绝不硬编码任何 SSH 口令或 sudo 密码，全部由本机终端交互输入
#   - 强制 HostKeyAlias=142.11.220.181 / StrictHostKeyChecking=yes / IdentitiesOnly=yes
#   - 仅推送到隔离目录，复用 stunnel4 8451 -> 127.0.0.1:18895

$ErrorActionPreference = "Stop"

$ProjectDir = Split-Path -Parent $PSScriptRoot
$VpsHost    = "vpsadmin@100.111.40.57"
$KeyPath    = "C:\Users\25786\.ssh\id_ed25519"
$HostAlias  = "142.11.220.181"
$PublicUrl  = "https://zyh625.duckdns.org:8451"

$SshOpts = @(
    "-o", "HostKeyAlias=$HostAlias",
    "-o", "StrictHostKeyChecking=yes",
    "-o", "IdentitiesOnly=yes",
    "-i", $KeyPath
)

Write-Host "`n[1/4] 打包星屿严选发布包..." -ForegroundColor Cyan
python "$PSScriptRoot\pack-xingyu.py"
if ($LASTEXITCODE -ne 0) { throw "打包失败" }

$TarLocal = Join-Path $ProjectDir "artifacts\xingyu-mall-release.tar.gz"
$ShLocal  = Join-Path $PSScriptRoot "install-xingyu.sh"
if (-not (Test-Path $TarLocal)) { throw "未找到发布包：$TarLocal" }

Write-Host "`n[2/4] 上传发布包与安装脚本至 VPS（请输入 SSH 私钥口令）..." -ForegroundColor Cyan
scp @SshOpts $TarLocal "${VpsHost}:/tmp/xingyu-mall-release.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "上传发布包失败" }
scp @SshOpts $ShLocal "${VpsHost}:/tmp/install-xingyu.sh"
if ($LASTEXITCODE -ne 0) { throw "上传安装脚本失败" }

Write-Host "`n[3/4] 在 VPS 执行隔离安装（请在终端输入 sudo 密码）..." -ForegroundColor Cyan
ssh -t @SshOpts $VpsHost "sudo -v </dev/tty && sudo sed -i 's/\r$//' /tmp/install-xingyu.sh && sudo bash /tmp/install-xingyu.sh /tmp/xingyu-mall-release.tar.gz; rc=`$?; rm -f /tmp/xingyu-mall-release.tar.gz /tmp/install-xingyu.sh; exit `$rc"
if ($LASTEXITCODE -ne 0) { throw "VPS 端安装返回非零状态：$LASTEXITCODE" }

Write-Host "`n[4/4] 从本机验收公网 HTTPS 健康检查..." -ForegroundColor Cyan
$ExternalOk = $false
$ExternalDetail = ""
try {
    $resp = Invoke-RestMethod -Uri "$PublicUrl/api/health" -TimeoutSec 15
    $ExternalOk = ($resp.ok -eq $true)
    $ExternalDetail = ($resp | ConvertTo-Json -Compress)
    Write-Host "    外部 HTTPS 验收成功：$ExternalDetail" -ForegroundColor Green
} catch {
    $ExternalDetail = $_.Exception.Message
    Write-Host "    外部 HTTPS 验收失败（可能当前网络无 IPv6）：$ExternalDetail" -ForegroundColor Yellow
}

$ReportPath = Join-Path $ProjectDir "artifacts\deployment-report.json"
$Report = [ordered]@{
    timestamp      = (Get-Date).ToString("o")
    publicUrl      = "$PublicUrl/"
    payUrl         = "$PublicUrl/pay.html"
    adminUrl       = "$PublicUrl/admin.html"
    loopback       = "127.0.0.1:18895"
    externalOk     = $ExternalOk
    externalDetail = $ExternalDetail
}
$Report | ConvertTo-Json | Set-Content -Encoding UTF8 -Path $ReportPath
Write-Host "`n部署完成！结果已保存至：$ReportPath" -ForegroundColor Green
Write-Host "商城前台：$PublicUrl/"
Write-Host "模拟支付：$PublicUrl/pay.html"
Write-Host "管理后台：$PublicUrl/admin.html"
