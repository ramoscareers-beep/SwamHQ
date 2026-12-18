@echo off
setlocal
cd /d "%~dp0"
if exist "dist\SwamHQ.exe" (
    start "" "dist\SwamHQ.exe" %*
    exit /b
)
if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" swamhq.py --desktop %*
    exit /b
)
python -B swamhq.py %*
if errorlevel 1 pause
