# 内存采样器：按时间片记录 定格 壳进程 + 其 WebView2 全部子孙进程的 Working Set。
# 用法：powershell -NoProfile -File tools\mem-sampler.ps1 -Out I:\Temp\sf-mem.tsv -Seconds 40
# 说明：进程随时会退出，所有父链查找都按字符串键并判空，避免拿到 $null 键直接炸掉整轮采样。
param(
  [string]$Out = 'I:\Temp\sf-mem.tsv',
  [int]$Seconds = 40
)

$shell = Get-Process stillframe-desktop -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $shell) { Write-Output 'NO_SHELL'; exit 1 }
$rootPid = [string]$shell.Id
$deadline = (Get-Date).AddSeconds($Seconds)
$rows = New-Object System.Collections.Generic.List[string]

while ((Get-Date) -lt $deadline) {
  $parentOf = @{}
  foreach ($p in (Get-CimInstance Win32_Process -Filter "name='msedgewebview2.exe' or name='stillframe-desktop.exe'")) {
    $parentOf[[string]$p.ProcessId] = [string]$p.ParentProcessId
  }
  $wsOf = @{}
  foreach ($p in (Get-Process -Name msedgewebview2,stillframe-desktop -ErrorAction SilentlyContinue)) {
    $wsOf[[string]$p.Id] = [int64]$p.WorkingSet64
  }

  $total = [int64]0
  $count = 0
  $shellWs = [int64]0
  foreach ($procId in $wsOf.Keys) {
    $cursor = [string]$procId
    $hops = 0
    while ($cursor -ne $rootPid -and $cursor -ne '' -and $hops -lt 8 -and $parentOf.ContainsKey($cursor)) {
      $cursor = [string]$parentOf[$cursor]
      $hops++
    }
    if ($cursor -eq $rootPid) {
      $total += $wsOf[$procId]
      $count++
      if ($procId -eq $rootPid) { $shellWs = $wsOf[$procId] }
    }
  }
  $rows.Add(('{0}	{1}	{2}	{3}	{4}' -f (Get-Date -Format 'HH:mm:ss.fff'), [math]::Round($total / 1MB, 1), $count,
      [math]::Round(($total - $shellWs) / 1MB, 1), [math]::Round($shellWs / 1MB, 1)))
  Start-Sleep -Milliseconds 400
}

$rows | Set-Content -Path $Out -Encoding utf8
$peak = ($rows | ForEach-Object { [double]($_ -split "`t")[1] } | Measure-Object -Maximum).Maximum
$lines = $rows.Count
$sum = ($rows | ForEach-Object { [double]($_ -split "`t")[1] } | Measure-Object -Sum).Sum
Write-Output ("PEAK_MB={0} AVG_MB={1} SAMPLES={2} PROC_MAX={3} WEB_PEAK_MB={4} SHELL_PEAK_MB={5}" -f $peak,
  [math]::Round($sum / $lines, 1), $lines,
  ($rows | ForEach-Object { [int]($_ -split "`t")[2] } | Measure-Object -Maximum).Maximum,
  ($rows | ForEach-Object { [double]($_ -split "`t")[3] } | Measure-Object -Maximum).Maximum,
  ($rows | ForEach-Object { [double]($_ -split "`t")[4] } | Measure-Object -Maximum).Maximum)
