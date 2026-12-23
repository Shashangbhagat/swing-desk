@echo off
cd /d "%~dp0"
title Swing Desk - Stopping...
echo Stopping Swing Desk servers...
taskkill /FI "WINDOWTITLE eq Swing Desk Backend*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Swing Desk Frontend*" /T /F >nul 2>&1
echo Swing Desk stopped.
timeout /t 2 /nobreak >nul
exit /b 0
