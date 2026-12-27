@echo off
setlocal
cd /d "%~dp0"
node.exe scripts\checkpoint.mjs --accept
set "RESULT=%ERRORLEVEL%"
echo.
echo Acceptance exit code: %RESULT%
pause
exit /b %RESULT%
