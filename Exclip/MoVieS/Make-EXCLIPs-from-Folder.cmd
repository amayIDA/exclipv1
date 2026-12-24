@echo off
setlocal
set "folder=%~1"
if not defined folder set "folder=%USERPROFILE%\Downloads\Videos"
set OMP_NUM_THREADS=4
set OPENBLAS_NUM_THREADS=1
"%~dp0.venv\Scripts\python.exe" -u -X faulthandler "%~dp0batch_exclip.py" "%folder%"
if errorlevel 1 (
    echo Some files could not be exported. Check the logs in out\Ultra-Library.
    if "%~1"=="" pause
    exit /b 1
)
start "" "%~dp0out\Ultra-Library\index.html"
