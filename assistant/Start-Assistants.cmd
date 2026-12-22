@echo off
cd /d "%~dp0"
node --env-file=.env src/server.mjs
pause
