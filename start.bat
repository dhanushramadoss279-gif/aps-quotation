@echo off
cd /d "%~dp0backend"
echo Starting APS Quotation Generator on http://localhost:4000  (close this window to stop)
start "" http://localhost:4000
node src/server.js
pause
