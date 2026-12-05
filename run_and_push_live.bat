@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [%date% %time%] 開始執行全市場三引擎掃描並同步至 GitHub live-data...
python cli.py scan-all --expand-finviz --force
if errorlevel 1 (
  echo [ERROR] 掃描失敗，中止推送。
  exit /b 1
)
git fetch origin live-data --depth=1 >nul 2>&1
if exist "_tmp_prev_history.json" del /q "_tmp_prev_history.json"
git show origin/live-data:scan_history.json > "_tmp_prev_history.json" 2>nul
if exist "_tmp_prev_history.json" (
  python build_pages.py --out _live_data --data-only --prev-history _tmp_prev_history.json --event local_hourly_push
  del /q "_tmp_prev_history.json"
) else (
  python build_pages.py --out _live_data --data-only --event local_hourly_push
)
for /f "delims=" %%u in ('git remote get-url origin') do set ORIGIN_URL=%%u
pushd _live_data
git init -b live-data >nul 2>&1
git config http.sslBackend openssl
git config user.name "US-Stock-Trader"
git config user.email "trader@users.noreply.github.com"
git add .
git commit -m "chore(data): local live push" >nul 2>&1
git push --force "%ORIGIN_URL%" live-data
popd
rmdir /s /q _live_data
echo [%date% %time%] 已成功更新雲端 live-data！（網頁 2 秒內即可看到最新報價與買入建議）
