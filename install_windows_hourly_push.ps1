# 安裝 Windows 靜默背景排程：直接使用 pythonw.exe，完全不會跳出黑窗！
# 美股盤前/盤中/盤後自動每 30 分鐘掃描直推；休市時段自動每 60 分鐘掃描直推。
$TaskName = "USStock3EngineHourlyPush"
$PythonW = "C:\Users\user\AppData\Local\Programs\Python\Python313\pythonw.exe"
$ScriptPath = Join-Path $PSScriptRoot "push_live_data.py"

$Action = New-ScheduledTaskAction -Execute $PythonW -Argument "`"$ScriptPath`" --smart" -WorkingDirectory $PSScriptRoot
$Trigger1 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(30) -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Days 3650)
$Trigger2 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 8) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger @($Trigger1, $Trigger2) -Settings $Settings -Description "Silent auto-scan US Stocks 3-Engine and push live-data to GitHub (30m during US hours, 60m off-hours)" -Force | Out-Null
Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State | Format-Table -AutoSize
Get-ScheduledTaskInfo -TaskName $TaskName | Select-Object LastRunTime, NextRunTime, LastTaskResult | Format-Table -AutoSize
