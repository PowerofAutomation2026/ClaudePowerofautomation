@echo off
rem Double-click to deploy Camera Recorder. Only the Environment ID is required (one optional question: press Enter).
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse '%~dp0' -File | Unblock-File; & '%~dp0scripts\Deploy-CameraRecorder.ps1' %*"
echo.
pause
