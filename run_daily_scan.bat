@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo  每日盤前/盤後自動掃描 (Deemer ETF + Minervini VCP + 小盤雷達)
echo ============================================================
python cli.py scan-all --expand-finviz
echo.
echo 掃描報告與 TradingView 清單已儲存於 data\scan_results\
pause
