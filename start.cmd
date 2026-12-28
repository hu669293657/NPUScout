@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1 || goto missing
:menu
echo.
echo    芯探 NPUScout  1.1.1
echo    1  安装并检查环境
echo    2  安装并打开演示报告
echo    3  安装并接入 Codex
echo    4  其他客户端接入说明
echo    5  查询历史案例
echo    6  安装及排错帮助
echo    0  退出
choice /c 1234560 /n /m "请选择 "
if errorlevel 7 exit /b
if errorlevel 6 (start "" notepad "INSTALL.md" & goto menu)
if errorlevel 5 (node bin\npuscout.js list & goto menu)
if errorlevel 4 (start "" notepad "docs\clients.md" & goto menu)
if errorlevel 3 (node install.js --codex & goto menu)
if errorlevel 2 (node scripts\show-demo.js & goto menu)
node install.js
goto menu
:missing
echo 请安装 Node.js 24 或更高版本和 Python 3，再重新打开。
pause
exit /b 1
