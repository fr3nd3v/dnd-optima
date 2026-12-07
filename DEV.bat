@echo off
setlocal
cd /d "%~dp0"
where npm >nul 2>nul || goto missing
if not exist "node_modules\vite" goto missing
set "PORT=3000"
call npm run dev
exit /b %errorlevel%
:missing
echo Install Node.js 24 LTS or later and run SETUP.bat first.
pause
exit /b 1
