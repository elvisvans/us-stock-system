@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動美股三引擎投機指揮中心...
python cli.py serve --port 8765
pause
