@echo off
setlocal
if "%~1"=="" (
  echo Drag one or more original Ultra .exclip files onto this command.
  pause
  exit /b 1
)
"%~dp0.venv\Scripts\python.exe" -u "%~dp0compact2_exclip.py" %*
if errorlevel 1 (
  echo The conversion stopped. Check the message above.
  pause
  exit /b 1
)
echo Verified copies saved under "%~dp0out\Ultra-Compact2"
pause
