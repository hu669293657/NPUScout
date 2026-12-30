@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1 || goto missing
:menu
echo.
echo    芯探 NPUScout  1.5.0
echo    1  安装并检查环境
echo    2  安装并打开演示报告
echo    3  安装并接入 Codex
echo    4  其他客户端接入说明
echo    5  查询历史案例
echo    6  安装及排错帮助
echo    7  检查 Codex 插件更新
echo    8  从 GitHub 更新 Codex 插件
echo    9  回滚 Codex 插件
echo    0  退出
choice /c 1234567890 /n /m "请选择 "
if errorlevel 10 exit /b
if errorlevel 9 (node update.js --rollback --codex & goto menu)
if errorlevel 8 (node update.js --codex & goto menu)
if errorlevel 7 (node update.js --check --codex & goto menu)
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
