@echo off
setlocal
cd /d "%~dp0"
set "NODE_ENV=development"
set "RUBY_STERILE_PREVIEW=true"
set "NODE_OPTIONS="
set "RUNTIME=%ProgramFiles%\nodejs\node.exe"
if not exist "%RUNTIME%" set "RUNTIME=node.exe"
"%RUNTIME%" manage.mjs
pause
