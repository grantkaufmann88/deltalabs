@echo off
cd /d "%~dp0"
node --env-file=.env.demo src/server.mjs
pause
