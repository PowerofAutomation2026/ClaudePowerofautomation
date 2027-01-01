@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse '%~dp0' -File | Unblock-File; & '%~dp0scripts\Deploy-OwnershipCommandCenter.ps1' %*"
rem Double-clicked: keep the window open so the result can be read.
if "%~1"=="" pause
