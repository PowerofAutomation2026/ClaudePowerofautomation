@echo off
setlocal
rem Runs the deployment and keeps this window open, so that the result and the log file name stay readable.
set "PE_DIR=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath $env:PE_DIR -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Deploy-ProductExplorer.ps1" %*
set "PE_CODE=%ERRORLEVEL%"
echo.
if not "%PE_CODE%"=="0" echo The deployment did not finish. Read the message above; the log file is in the logs folder.
pause
exit /b %PE_CODE%
