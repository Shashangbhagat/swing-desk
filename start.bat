@echo off
setlocal EnableExtensions
cd /d "%~dp0"

title Swing Desk - Starting...

:: ------------------------------------------------------------
:: 1. Refresh PATH from Windows Registry (Machine + User)
:: ------------------------------------------------------------
for /f "usebackq tokens=*" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')" 2^>nul`) do (
    if not "%%P"=="" set "PATH=%%P"
)
if exist "%~dp0.node\node.exe" set "PATH=%~dp0.node;%PATH%"

:: ------------------------------------------------------------
:: 2. Check required runtime artifacts; run setup once if missing
:: ------------------------------------------------------------
set "MISSING_FILE="
if not exist "%~dp0backend\.venv\Scripts\python.exe" set "MISSING_FILE=%~dp0backend\.venv\Scripts\python.exe"
if not defined MISSING_FILE if not exist "%~dp0frontend\node_modules\.bin\vite.cmd" set "MISSING_FILE=%~dp0frontend\node_modules\.bin\vite.cmd"
if not defined MISSING_FILE goto :resolve_npm

echo [!] First-time setup needed (missing "%MISSING_FILE%").
echo     Running setup.bat --no-launch...
echo.
call "%~dp0setup.bat" --no-launch
if errorlevel 1 (
    set "FAIL_MSG=setup.bat failed. Cannot start Swing Desk."
    goto :fail_exit
)

set "MISSING_FILE="
if not exist "%~dp0backend\.venv\Scripts\python.exe" set "MISSING_FILE=%~dp0backend\.venv\Scripts\python.exe"
if not defined MISSING_FILE if not exist "%~dp0frontend\node_modules\.bin\vite.cmd" set "MISSING_FILE=%~dp0frontend\node_modules\.bin\vite.cmd"
if defined MISSING_FILE (
    set "FAIL_MSG=Required file still missing after setup: %MISSING_FILE%"
    goto :fail_exit
)

if exist "%~dp0.node\node.exe" set "PATH=%~dp0.node;%PATH%"

:: ------------------------------------------------------------
:: 3. Ensure active Node.js is >= 20 and resolve npm.cmd
:: ------------------------------------------------------------
:resolve_npm
set "NODE_MAJOR_OK=0"
set "CHECK_MAJOR="
if exist "%~dp0.node\node.exe" set "PATH=%~dp0.node;%PATH%"
for /f "usebackq delims=" %%M in (`node -p "process.versions.node.split('.')[0]" 2^>nul`) do (
    set "CHECK_MAJOR=%%M"
)
if defined CHECK_MAJOR (
    echo "%CHECK_MAJOR%"| findstr /R "^\"[0-9][0-9]*\"$" >nul 2>&1
    if not errorlevel 1 if %CHECK_MAJOR% GEQ 20 set "NODE_MAJOR_OK=1"
)
if "%NODE_MAJOR_OK%"=="1" goto :find_npm_cmd

echo [!] Active Node.js is missing or older than v20. Running setup.bat --no-launch...
call "%~dp0setup.bat" --no-launch
if errorlevel 1 (
    set "FAIL_MSG=setup.bat failed while preparing Node.js 22 LTS."
    goto :fail_exit
)
if exist "%~dp0.node\node.exe" set "PATH=%~dp0.node;%PATH%"

:find_npm_cmd
set "NPM_CMD="
if exist "%~dp0.node\npm.cmd" set "NPM_CMD=%~dp0.node\npm.cmd"
if not defined NPM_CMD for /f "usebackq delims=" %%E in (`where npm.cmd 2^>nul`) do (
    if not defined NPM_CMD set "NPM_CMD=%%E"
)
if not defined NPM_CMD if exist "%ProgramFiles%\nodejs\npm.cmd" set "NPM_CMD=%ProgramFiles%\nodejs\npm.cmd"
if not defined NPM_CMD if exist "%LOCALAPPDATA%\Programs\nodejs\npm.cmd" set "NPM_CMD=%LOCALAPPDATA%\Programs\nodejs\npm.cmd"
if not defined NPM_CMD (
    set "FAIL_MSG=npm.cmd was not found. Please run setup.bat first."
    goto :fail_exit
)
for %%D in ("%NPM_CMD%") do set "PATH=%%~dpD;%PATH%"

:: ------------------------------------------------------------
:: 4. Clean up any old Swing Desk windows and launch fresh
:: ------------------------------------------------------------
taskkill /FI "WINDOWTITLE eq Swing Desk Backend*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Swing Desk Frontend*" /T /F >nul 2>&1

echo Starting Swing Desk Backend and Frontend...
start "Swing Desk Backend" /min /D "%~dp0backend" "%~dp0backend\.venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8000
start "Swing Desk Frontend" /min /D "%~dp0frontend" "%NPM_CMD%" run dev -- --host 127.0.0.1 --port 5173

timeout /t 5 /nobreak >nul
start "" http://127.0.0.1:5173

cls
title Swing Desk - Running
echo ========================================
echo   Servers started!
echo   Swing Desk is open in your browser.
echo   Backend:  http://127.0.0.1:8000
echo   Frontend: http://127.0.0.1:5173
echo ========================================
echo Keep this window open while using Swing Desk.
echo Press any key here to stop the servers...
pause >nul
call "%~dp0stop.bat"
exit /b 0

:fail_exit
echo.
echo [ERROR] %FAIL_MSG%
pause
exit /b 1
