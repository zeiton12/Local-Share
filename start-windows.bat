@echo off
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Node.js was not found. Install Node.js 20 or newer first.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing dependencies...
  call npm install || exit /b 1
)
call npm start
pause
