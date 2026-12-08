# =============================================================================
# 从服务器拉取最新备份到本机（M0-01「同步到服务器之外」）
# =============================================================================
# 用法：powershell -File scripts\拉取备份.ps1
# 说明：本机不是常开服务器，因此采用「随时可拉取 + 保留最近 10 份」的方式。
#       真正的异地自动同步需要对象存储凭据（未提供），此项为手动兜底。
# =============================================================================

$ErrorActionPreference = 'Stop'

$host_ = '43.142.250.57'
$user = 'ubuntu'
$key = 'F:\DSH\tmp\server-key.pem'
$localDir = 'F:\DSH\liveblog-backups'

if (-not (Test-Path $localDir)) {
    New-Item -ItemType Directory -Path $localDir -Force | Out-Null
}

Write-Host '=== 查询服务器最新备份 ==='
$latest = (ssh -i $key -o StrictHostKeyChecking=no "$user@$host_" 'cat /opt/liveblog/backups/.latest').Trim()
if (-not $latest) {
    Write-Error '服务器上没有备份文件，请先运行 backup.sh'
}
$name = Split-Path $latest -Leaf
Write-Host "  最新备份: $name"

$localPath = Join-Path $localDir $name
if (Test-Path $localPath) {
    Write-Host "  本地已存在，跳过下载: $localPath"
} else {
    Write-Host '=== 下载 ==='
    scp -i $key -o StrictHostKeyChecking=no "${user}@${host_}:$latest" $localPath
    $size = [Math]::Round((Get-Item $localPath).Length / 1KB, 1)
    Write-Host "  完成: $localPath ($size KB)"
}

# 保留最近 10 份
$old = Get-ChildItem $localDir -Filter 'liveblog-*.tar.gz' | Sort-Object LastWriteTime -Descending | Select-Object -Skip 10
if ($old) {
    $old | Remove-Item -Force
    Write-Host "  清理旧备份 $($old.Count) 份"
}

$all = Get-ChildItem $localDir -Filter 'liveblog-*.tar.gz'
Write-Host "=== 本地现有 $($all.Count) 份备份 ==="
$all | Sort-Object LastWriteTime -Descending | Select-Object -First 5 | ForEach-Object {
    Write-Host ("  {0}  {1} KB" -f $_.Name, [Math]::Round($_.Length / 1KB, 1))
}