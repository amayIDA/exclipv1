@echo off
cd /d "%~dp0"
".venv\Scripts\python.exe" -u src\infer_davis_nvs.py --name motocross-bumps
if errorlevel 1 (
    pause
    exit /b 1
)
echo Saved to "%CD%\out\motocross-bumps\output_render.mp4"
