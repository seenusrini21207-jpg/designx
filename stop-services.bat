@echo off
echo Stopping College Bus Transport demo services...
taskkill /F /IM cloudflared.exe >nul 2>&1
taskkill /F /IM node.exe >nul 2>&1
taskkill /F /IM mysqld.exe >nul 2>&1
echo Done! All services stopped.
pause
