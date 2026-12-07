@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || goto missing
where npm >nul 2>nul || goto missing
node -e "if (+process.versions.node.split('.')[0] < 24) process.exit(1)" || goto missing
call npm ci || goto failed
call npm run build || goto failed
call npm run init || goto failed
echo Setup complete. Run START.bat.
pause
exit /b 0
:missing
echo Install Node.js 24 LTS or later with npm, then run SETUP.bat again.
pause
exit /b 1
:failed
echo Setup failed. See the error above.
pause
exit /b 1
