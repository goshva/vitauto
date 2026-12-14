@echo off
rem Запускает start-local.ps1 из корня проекта (git pull -> сиды -> сервер).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-local.ps1"
pause