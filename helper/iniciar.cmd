@echo off
setlocal
cd /d "%~dp0"
if "%PORT%"=="" set "PORT=8760"
echo helper: http://127.0.0.1:%PORT%/    (Ctrl+C para terminar)
start "" "http://127.0.0.1:%PORT%/"
node "js\server.js"
