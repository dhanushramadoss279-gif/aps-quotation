@echo off
setlocal
cd /d "%~dp0"
echo ===== APS Fabrication Quotation Generator - first-time setup =====
where node >nul 2>nul
if errorlevel 1 ( echo Node.js is not installed. Install Node.js LTS from https://nodejs.org and run this again. & pause & exit /b 1 )
echo [1/3] Installing backend packages...
cd backend
call npm install || goto :fail
cd ..\frontend
echo [2/3] Installing web app packages...
call npm install || goto :fail
echo [3/3] Building the web app...
call npm run build || goto :fail
cd ..
echo.
echo Setup finished. Run start.bat and open http://localhost:4000
pause
exit /b 0
:fail
echo.
echo Setup stopped because a step failed. Read the message above, fix it and run setup.bat again.
pause
exit /b 1
