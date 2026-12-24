@echo off
setlocal
"%~dp0.venv\Scripts\python.exe" -u "%~dp0make_exclip.py" %*
if not "%errorlevel%"=="0" (
    echo EXCLIP export failed. See the message above.
    if "%~1"=="" pause
    exit /b 1
)
exit /b 0
