@echo off
rem Double-click me. The only question is the environment ID. Extra switches can be added on a command line (see README).
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse '%~dp0' -File | Unblock-File; & '%~dp0scripts\Deploy-Agent365Connector.ps1' %*"
set "RC=%ERRORLEVEL%"
rem Started by double-click (no arguments): keep the window open so the next steps can be read.
if "%~1"=="" (
  echo.
  pause
)
exit /b %RC%
