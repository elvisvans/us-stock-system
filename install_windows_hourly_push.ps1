# 安裝 Windows 工作排程器：開機期間每 30 分鐘自動掃描並直推 GitHub live-data（零 GitHub cron 延遲！）
# 用法（在 PowerShell 執行）：powershell -ExecutionPolicy Bypass -File .\install_windows_hourly_push.ps1

param(
    [int]$IntervalMinutes = 60
)

$TaskName = "USStock3EngineHourlyPush"
$ScriptPath = Join-Path $PSScriptRoot "run_and_push_live.bat"

$Action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$ScriptPath`"" -WorkingDirectory $PSScriptRoot
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 8)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description "Hourly US Stock 3-Engine scan and push to GitHub live-data branch" -Force | Out-Null
Write-Host "已安裝 Windows 排程任務 '$TaskName'：每 $IntervalMinutes 分鐘自動掃描並更新你的線上網站！" -ForegroundColor Green
Write-Host "如需移除，執行：Unregister-ScheduledTask -TaskName $TaskName -Confirm:`$false" -ForegroundColor Yellow
