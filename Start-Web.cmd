@echo off
setlocal
cd /d "%~dp0"
echo Topology Studio - local offline application
echo Requires an existing Node.js 24 installation. No software is installed.
echo.
echo Open http://127.0.0.1:3146 after the READY message.
echo Keep this console open. Press Ctrl+C to stop the local server.
echo.
node.exe scripts\serve.mjs
if errorlevel 1 pause
