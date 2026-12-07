@echo off
title Masareefy Local Server
cd /d "%~dp0"
echo Starting Masareefy PWA on http://localhost:8080 ...
echo Keep this window open while using the app.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8080"
python -m http.server 8080
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start local server. Make sure Python is installed and port 8080 is free.
  pause
)
