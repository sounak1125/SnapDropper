@echo off
setlocal
echo Installing SnapDropper for your Windows account.
echo The first setup downloads approximately 181 MB. Leave this window open.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0files\Setup.ps1" -Prebuilt
if errorlevel 1 (
  echo Installation did not finish. See the message above.
  pause
  exit /b 1
)
pause
