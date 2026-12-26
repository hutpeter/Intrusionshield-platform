@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 24 or later is required. Install Node.js and try again.
  pause
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0]) < 24) process.exit(1)"
if errorlevel 1 (
  echo Node.js 24 or later is required.
  pause
  exit /b 1
)
echo Starting Ruby Facilities Management.
echo Open http://127.0.0.1:4483 in your browser once the server starts.
echo Keep this window open. Ctrl+C stops the demo.
node demo/server.ts
pause
