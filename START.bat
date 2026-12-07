@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || goto missing
if not exist "dist\server\src\index.js" goto missing
if not exist "dist\client\index.html" goto missing
if not exist "node_modules\express" goto missing
if not defined PORT set "PORT=3000"
node dist\server\src\index.js --open
if errorlevel 1 (
  echo The server could not start. See the error above.
  pause
  exit /b 1
)
exit /b 0
:missing
echo Install Node.js 24 LTS or later and run SETUP.bat first.
pause
exit /b 1
