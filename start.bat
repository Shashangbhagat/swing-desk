@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "REPO_ROOT=%~dp0"
if "%REPO_ROOT:~-1%"=="\" set "REPO_ROOT=%REPO_ROOT:~0,-1%"

if not exist "%REPO_ROOT%\backend\.venv\Scripts\uvicorn.exe" goto :run_setup
if not exist "%REPO_ROOT%\frontend\node_modules\.bin\vite.cmd" goto :run_setup
goto :resolve_npm

:run_setup
echo First-time setup incomplete. Running setup.bat...
set "SWING_DESK_LAUNCHED_FROM_START=1"
call "%REPO_ROOT%\setup.bat"
set "SWING_DESK_LAUNCHED_FROM_START="
if errorlevel 1 exit /b 1
if not exist "%REPO_ROOT%\backend\.venv\Scripts\uvicorn.exe" exit /b 1
if not exist "%REPO_ROOT%\frontend\node_modules\.bin\vite.cmd" exit /b 1

:resolve_npm
set "NPM_CMD="
for /f "usebackq delims=" %%E in (`where npm.cmd 2^>nul`) do (
    if not defined NPM_CMD set "NPM_CMD=%%E"
)
if not defined NPM_CMD (
    for /f "usebackq tokens=*" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')" 2^>nul`) do (
        if not "%%P"=="" set "PATH=%%P"
    )
    for /f "usebackq delims=" %%E in (`where npm.cmd 2^>nul`) do (
        if not defined NPM_CMD set "NPM_CMD=%%E"
    )
)
if not defined NPM_CMD if exist "%ProgramFiles%\nodejs\npm.cmd" set "NPM_CMD=%ProgramFiles%\nodejs\npm.cmd"
if not defined NPM_CMD if exist "%LOCALAPPDATA%\Programs\nodejs\npm.cmd" set "NPM_CMD=%LOCALAPPDATA%\Programs\nodejs\npm.cmd"
if not defined NPM_CMD goto :missing_npm

for %%D in ("%NPM_CMD%") do set "PATH=%%~dpD;%PATH%"
goto :launch

:missing_npm
echo [ERROR] npm.cmd was not found. Re-run setup.bat to install Node.js LTS.
pause
exit /b 1

:launch
echo Starting Swing Desk Backend and Frontend...

pushd "%REPO_ROOT%\backend"
start "Swing Desk Backend" /min cmd /c ".venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000"
popd

pushd "%REPO_ROOT%\frontend"
start "Swing Desk Frontend" /min cmd /c "npm.cmd run dev -- --host 127.0.0.1 --port 5173"
popd

timeout /t 4 /nobreak >nul
start "" http://127.0.0.1:5173

echo.
echo Swing Desk is running at http://127.0.0.1:5173
echo Leave the two minimized "Swing Desk" windows running while you trade.
echo Double-click stop.bat when you are done.
timeout /t 3 /nobreak >nul
exit /b 0
