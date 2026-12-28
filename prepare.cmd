@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || goto fail
node bin\insight.js doctor || goto fail
node bin\insight.js config || goto fail
echo Ready. Merge the generated settings into your MCP client.
explorer "%~dp0integration\local"
pause
exit /b 0
:fail
echo Check Node.js 24 and the error above.
pause
exit /b 1
