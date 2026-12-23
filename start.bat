@echo off
setlocal EnableExtensions
cd /d "%~dp0"

if not exist "%~dp0backend\.venv\Scripts\python.exe" goto :run_setup
if not exist "%~dp0frontend\node_modules" goto :run_setup
goto :launch

:run_setup
echo First-time setup not found. Running setup.bat...
call "%~dp0setup.bat"
if errorlevel 1 exit /b 1
if not exist "%~dp0backend\.venv\Scripts\python.exe" exit /b 1
if not exist "%~dp0frontend\node_modules" exit /b 1

:launch
echo Starting Swing Desk Backend and Frontend...

pushd "%~dp0backend"
start "Swing Desk Backend" /min cmd /c ".venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000"
popd

pushd "%~dp0frontend"
start "Swing Desk Frontend" /min cmd /c "npm run dev -- --host 127.0.0.1 --port 5173"
popd

timeout /t 4 /nobreak >nul
start "" http://127.0.0.1:5173

echo.
echo Swing Desk is running at http://127.0.0.1:5173
echo Leave the two minimized "Swing Desk" windows running while you trade.
echo Double-click stop.bat when you are done.
timeout /t 3 /nobreak >nul
exit /b 0
