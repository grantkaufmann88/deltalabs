@echo off
cd /d "%~dp0"
room_app\.venv\Scripts\python.exe room_app\tars.py --server http://localhost:4874
pause
