@echo off
rem Double-click to deploy Video Recorder. You will only be asked for the Environment ID.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse '%~dp0' -File | Unblock-File; & '%~dp0scripts\Deploy-VideoRecorder.ps1' %*"
echo.
pause
