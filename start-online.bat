@echo off
setlocal
echo ========================================================
echo   College Bus Transport System - Starting Online Demo
echo ========================================================

:: Ensure Node and tools are in PATH
set "PATH=C:\Program Files\nodejs;C:\Program Files\MySQL\MySQL Server 8.4\bin;C:\Users\SRINIVASAN V\tools;%PATH%"

cd /d "%~dp0"

:: Check if MySQL is already running on port 3306
netstat -ano | findstr :3306 | findstr LISTENING >nul
if %ERRORLEVEL% NEQ 0 (
    echo [1/3] Starting MySQL Server...
    start "MySQL Server" /min "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqld.exe" --defaults-file="C:\Users\SRINIVASAN V\.mysql_data\my.ini" --console
    timeout /t 3 /nobreak >nul
) else (
    echo [1/3] MySQL Server is already running.
)

:: Start Express application
echo [2/3] Starting Express Server...
start "College Bus App" node server.js
timeout /t 2 /nobreak >nul

:: Start Cloudflare Tunnel
echo [3/3] Starting Public Cloudflare Tunnel...
start "Cloudflare Tunnel" "C:\Users\SRINIVASAN V\tools\cloudflared.exe" tunnel --url http://localhost:3000

echo.
echo ========================================================
echo App is online!
echo Local URL: http://localhost:3000
echo Check the Cloudflare Tunnel window for your public HTTPS URL.
echo ========================================================
pause
