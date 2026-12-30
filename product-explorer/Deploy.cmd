@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse '%~dp0' -File -Exclude node_modules | Unblock-File; & '%~dp0Deploy-ProductExplorer.ps1' %*"
pause
