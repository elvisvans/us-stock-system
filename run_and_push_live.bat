@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在執行全市場即時掃描並直接更新線上網站 (約 30–40 秒)...
python push_live_data.py --event manual_pc_push
if errorlevel 1 (
  echo [失敗] 請查看 data\hourly_push.log
) else (
  echo [完成] 公開網站 https://elvisvans.github.io/us-stock-system/ 已更新至最新數據！
)
pause
