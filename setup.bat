@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "REPO_ROOT=%~dp0"
if "%REPO_ROOT:~-1%"=="\" set "REPO_ROOT=%REPO_ROOT:~0,-1%"

set "NO_LAUNCH=0"
for %%A in (%*) do (
    if /i "%%~A"=="--no-launch" set "NO_LAUNCH=1"
)

set "PYTHON_EXE="
set "PY_VER="
set "NODE_EXE="
set "NODE_VER="
set "NPM_CMD="
set "NPM_VER="
set "IS_ONLINE=0"

set "STATUS_PY=FAILED"
set "STATUS_NODE=FAILED"
set "STATUS_VCREDIST=FAILED"
set "STATUS_VENV=FAILED"
set "STATUS_FRONTEND=FAILED"
set "STATUS_SHORTCUT=SKIPPED"

title Swing Desk Setup - Starting
echo ============================================================
echo   Swing Desk - Self-Healing One-Click Windows Setup
echo ============================================================
echo.

:: ------------------------------------------------------------
:: [1/7] Network sanity check
:: ------------------------------------------------------------
title Swing Desk Setup - [1/7] Checking internet connection
echo [1/7] Checking internet connection...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -Uri 'https://www.python.org' -Method Head -TimeoutSec 5 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 set "IS_ONLINE=1"
if "%IS_ONLINE%"=="1" goto :online_ok
ping -n 1 -w 2000 1.1.1.1 >nul 2>&1
if not errorlevel 1 set "IS_ONLINE=1"
if "%IS_ONLINE%"=="1" goto :online_ok
echo       [SKIPPED] Offline mode detected (downloads disabled unless needed)
goto :step_python

:online_ok
echo       [OK] Internet connection verified

:: ------------------------------------------------------------
:: [2/7] Python 3.12+ (ignoring Windows Store stub)
:: ------------------------------------------------------------
:step_python
echo.
title Swing Desk Setup - [2/7] Checking Python 3.12+
echo [2/7] Checking Python 3.12+...
call :detect_python
if not defined PYTHON_EXE goto :install_python
echo       [OK] Already installed (version %PY_VER%)
goto :python_ready

:install_python
call :require_online "Python 3.12"
if errorlevel 1 goto :fail_exit

winget --version >nul 2>&1
if errorlevel 1 goto :install_python_direct

echo       [DOWNLOADING] Python 3.12 via winget (~25 MB, please wait)...
echo       [INSTALLING] Running winget Python 3.12 setup (may take 30-90 seconds)...
winget install -e --id Python.Python.3.12 --scope user --disable-interactivity --accept-package-agreements --accept-source-agreements
call :refresh_path
call :detect_python
if defined PYTHON_EXE goto :python_installed_done

:install_python_direct
echo       [DOWNLOADING] Official Python 3.12.8 64-bit installer (~25 MB, please wait)...
set "PY_INSTALLER=%TEMP%\python-installer.exe"
if exist "%PY_INSTALLER%" del /f /q "%PY_INSTALLER%" >nul 2>&1
call :download_file "https://www.python.org/ftp/python/3.12.8/python-3.12.8-amd64.exe" "%PY_INSTALLER%"
if errorlevel 1 (
    echo       [FAIL] Could not download Python 3.12 installer.
    goto :fail_exit
)
echo       [INSTALLING] Installing Python 3.12 silently (may take 30-90 seconds)...
"%PY_INSTALLER%" /quiet InstallAllUsers=0 PrependPath=1 Include_test=0 SimpleInstall=1
set "PY_INST_ERR=%ERRORLEVEL%"
if exist "%PY_INSTALLER%" del /f /q "%PY_INSTALLER%" >nul 2>&1
if not "%PY_INST_ERR%"=="0" (
    echo       [FAIL] Python installer exited with code %PY_INST_ERR%.
    goto :fail_exit
)
call :refresh_path
call :detect_python
if not defined PYTHON_EXE (
    echo       [FAIL] Python installer finished, but python.exe could not be located.
    goto :fail_exit
)

:python_installed_done
echo       [DONE] Python %PY_VER% ready ("%PYTHON_EXE%")

:python_ready
set "STATUS_PY=OK"

:: ------------------------------------------------------------
:: [3/7] Node.js LTS (>= 20) & npm (portable fallback in .node\)
:: ------------------------------------------------------------
echo.
title Swing Desk Setup - [3/7] Checking Node.js LTS ^& npm
echo [3/7] Checking Node.js LTS ^& npm...
call :detect_node
if defined NODE_EXE if defined NPM_CMD (
    echo       [OK] Already installed (version Node %NODE_VER%, npm %NPM_VER%)
    goto :node_ready
)

echo [INFO] System Node.js is missing or older than v20. Keeping your global Node.js untouched and downloading portable Node.js LTS locally...
call :require_online "Portable Node.js 22 LTS"
if errorlevel 1 goto :fail_exit

echo       [DOWNLOADING] Portable Node.js 22 LTS zip (~30 MB, please wait)...
set "NODE_ZIP=%TEMP%\node-portable.zip"
set "NODE_EXTRACT=%TEMP%\node-portable-extract"
set "NODE_DEST=%~dp0.node"
set "NODE_URL="
if exist "%NODE_ZIP%" del /f /q "%NODE_ZIP%" >nul 2>&1
if exist "%NODE_EXTRACT%" rmdir /s /q "%NODE_EXTRACT%" >nul 2>&1

for /f "usebackq delims=" %%U in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $idx = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing; $lts = $idx | Where-Object { $_.version -like 'v22.*' -and $_.lts -ne $false } | Select-Object -First 1; if (-not $lts) { $lts = $idx | Where-Object { $_.lts -ne $false } | Select-Object -First 1 }; if ($lts) { Write-Output ('https://nodejs.org/dist/' + $lts.version + '/node-' + $lts.version + '-win-x64.zip') } else { Write-Output 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip' } } catch { Write-Output 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip' }" 2^>nul`) do (
    if not "%%U"=="" set "NODE_URL=%%U"
)
if not defined NODE_URL set "NODE_URL=https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip"

call :download_file "%NODE_URL%" "%NODE_ZIP%"
if errorlevel 1 (
    echo       [FAIL] Could not download portable Node.js zip from %NODE_URL%.
    goto :fail_exit
)

echo       [INSTALLING] Extracting portable Node.js LTS into .node\...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { New-Item -ItemType Directory -Force -Path $env:NODE_EXTRACT | Out-Null; Expand-Archive -Path $env:NODE_ZIP -DestinationPath $env:NODE_EXTRACT -Force; $sub = Get-ChildItem -Path $env:NODE_EXTRACT -Directory -Filter 'node-v*-win-x64' | Select-Object -First 1; if (-not $sub) { exit 2 }; if (Test-Path $env:NODE_DEST) { Remove-Item -Path $env:NODE_DEST -Recurse -Force }; Move-Item -Path $sub.FullName -Destination $env:NODE_DEST; exit 0 } catch { exit 1 }"
set "NODE_EXT_ERR=%ERRORLEVEL%"
if exist "%NODE_ZIP%" del /f /q "%NODE_ZIP%" >nul 2>&1
if exist "%NODE_EXTRACT%" rmdir /s /q "%NODE_EXTRACT%" >nul 2>&1
if not "%NODE_EXT_ERR%"=="0" (
    echo       [FAIL] Failed to extract portable Node.js LTS into "%~dp0.node".
    goto :fail_exit
)

set "PATH=%~dp0.node;%PATH%"
set "NODE_EXE=%~dp0.node\node.exe"
set "NPM_CMD=%~dp0.node\npm.cmd"
if not exist "%NODE_EXE%" (
    echo       [FAIL] Portable node.exe was not found in "%~dp0.node".
    goto :fail_exit
)
if not exist "%NPM_CMD%" (
    echo       [FAIL] Portable npm.cmd was not found in "%~dp0.node".
    goto :fail_exit
)
"%NODE_EXE%" -e "const v=parseInt(process.versions.node.split('.')[0],10); process.exit(v>=20?0:1)" >nul 2>&1
if errorlevel 1 (
    echo       [FAIL] Portable Node.js version check ^(^>= 20^) failed.
    goto :fail_exit
)
for /f "usebackq delims=" %%V in (`"%NODE_EXE%" -v 2^>nul`) do set "NODE_VER=%%V"
for /f "usebackq delims=" %%V in (`call "%NPM_CMD%" -v 2^>nul`) do set "NPM_VER=%%V"
echo       [DONE] Portable Node.js %NODE_VER% ^& npm %NPM_VER% ready in .node\

:node_ready
set "STATUS_NODE=OK"

:: ------------------------------------------------------------
:: [4/7] Microsoft Visual C++ Runtime (x64)
:: ------------------------------------------------------------
echo.
title Swing Desk Setup - [4/7] Checking Microsoft VC++ Runtime (x64)
echo [4/7] Checking Microsoft VC++ Runtime (x64)...
call :check_vcredist
if not errorlevel 1 (
    echo       [OK] Already installed (version VC++ 2015-2022 x64)
    goto :vcredist_ready
)

call :require_online "Microsoft VC++ Runtime (x64)"
if errorlevel 1 goto :fail_exit

winget --version >nul 2>&1
if not errorlevel 1 (
    echo       [DOWNLOADING] Microsoft VC++ Runtime x64 via winget (~24 MB, please wait)...
    echo       [INSTALLING] Running winget VC++ Runtime setup (may take 30-90 seconds)...
    winget install -e --id Microsoft.VCRedist.2015+.x64 --disable-interactivity --accept-package-agreements --accept-source-agreements
)
call :check_vcredist
if not errorlevel 1 goto :vcredist_installed_done

echo       [DOWNLOADING] Official Microsoft vc_redist.x64.exe (~24 MB, please wait)...
set "VCR_EXE=%TEMP%\vc_redist.x64.exe"
if exist "%VCR_EXE%" del /f /q "%VCR_EXE%" >nul 2>&1
call :download_file "https://aka.ms/vs/17/release/vc_redist.x64.exe" "%VCR_EXE%"
if errorlevel 1 (
    echo       [FAIL] Could not download vc_redist.x64.exe.
    goto :fail_exit
)
echo       [INSTALLING] Installing Microsoft VC++ Runtime x64 (may take 30-90 seconds)...
"%VCR_EXE%" /install /quiet /norestart
set "VCR_ERR=%ERRORLEVEL%"
if exist "%VCR_EXE%" del /f /q "%VCR_EXE%" >nul 2>&1
call :check_vcredist
if not errorlevel 1 goto :vcredist_installed_done
if "%VCR_ERR%"=="0" goto :vcredist_installed_done
if "%VCR_ERR%"=="1638" goto :vcredist_installed_done
if "%VCR_ERR%"=="3010" goto :vcredist_installed_done
echo       [FAIL] VC++ Runtime installer exited with code %VCR_ERR%.
goto :fail_exit

:vcredist_installed_done
echo       [DONE] Microsoft VC++ Runtime (x64) installed

:vcredist_ready
set "STATUS_VCREDIST=OK"

:: ------------------------------------------------------------
:: [5/7] Backend Virtual Environment & Python Packages
:: ------------------------------------------------------------
echo.
title Swing Desk Setup - [5/7] Setting up backend .venv ^& Python packages
echo [5/7] Setting up backend virtual environment ^& Python packages...
set "VENV_PY=%REPO_ROOT%\backend\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" goto :recreate_venv
"%VENV_PY%" -c "import sys; print(sys.version)" >nul 2>&1
if not errorlevel 1 goto :venv_exists

echo       [INSTALLING] Existing backend\.venv is broken; recreating...
rmdir /s /q "%REPO_ROOT%\backend\.venv" >nul 2>&1

:recreate_venv
echo       [INSTALLING] Creating backend\.venv...
"%PYTHON_EXE%" -m venv "%REPO_ROOT%\backend\.venv"
if errorlevel 1 (
    echo       [FAIL] Could not create backend\.venv.
    goto :fail_exit
)

:venv_exists
echo       [DOWNLOADING] Upgrading pip, setuptools, and wheel...
"%VENV_PY%" -m pip install --progress-bar on --upgrade pip setuptools wheel
if errorlevel 1 (
    echo       [FAIL] Failed to upgrade pip/setuptools/wheel inside backend\.venv.
    goto :fail_exit
)

echo       [DOWNLOADING] Installing Python packages from backend\requirements.txt (~80 MB, please wait)...
echo       [INSTALLING] Installing backend packages (may take 30-90 seconds)...
"%VENV_PY%" -m pip install --progress-bar on -r "%REPO_ROOT%\backend\requirements.txt"
if errorlevel 1 (
    echo       [FAIL] pip install failed for backend\requirements.txt.
    goto :fail_exit
)

"%VENV_PY%" -c "import uvicorn" >nul 2>&1
if not errorlevel 1 goto :backend_ready
echo       [INSTALLING] Retrying backend package install to verify uvicorn...
"%VENV_PY%" -m pip install --progress-bar on -r "%REPO_ROOT%\backend\requirements.txt"
"%VENV_PY%" -c "import uvicorn" >nul 2>&1
if errorlevel 1 (
    echo       [FAIL] uvicorn import failed inside backend\.venv.
    goto :fail_exit
)

:backend_ready
set "STATUS_VENV=OK"
echo       [DONE] Backend .venv ^& Python packages installed

:: ------------------------------------------------------------
:: [6/7] Frontend Dependencies (npm install)
:: ------------------------------------------------------------
echo.
title Swing Desk Setup - [6/7] Installing frontend packages (npm install)
echo [6/7] Installing frontend packages (npm install)...
set "NEED_NPM_INSTALL=0"
set "FE_DIR=%REPO_ROOT%\frontend"
powershell -NoProfile -Command "if (-not (Test-Path (Join-Path $env:FE_DIR 'node_modules\.bin\vite.cmd'))) { exit 1 } $lock = Join-Path $env:FE_DIR 'package-lock.json'; $nm = Join-Path $env:FE_DIR 'node_modules'; if ((Test-Path $lock) -and ((Get-Item $lock).LastWriteTimeUtc -gt (Get-Item $nm).LastWriteTimeUtc)) { exit 1 } exit 0" >nul 2>&1
if errorlevel 1 set "NEED_NPM_INSTALL=1"
if "%NEED_NPM_INSTALL%"=="0" (
    echo       [OK] Already installed (frontend\node_modules up to date)
    goto :frontend_ready
)

echo       [DOWNLOADING] Fetching frontend packages via npm (~60 MB, please wait)...
echo       [INSTALLING] Running npm install inside frontend\ (may take 30-90 seconds)...
pushd "%FE_DIR%"
call "%NPM_CMD%" install
set "NPM_ERR=%ERRORLEVEL%"
popd
if "%NPM_ERR%"=="0" if exist "%FE_DIR%\node_modules\.bin\vite.cmd" goto :frontend_install_done

echo       [!] npm install failed or vite.cmd missing. Cleaning node_modules and retrying once...
if exist "%FE_DIR%\node_modules" rmdir /s /q "%FE_DIR%\node_modules" >nul 2>&1
if exist "%~dp0.node\npm.cmd" set "NPM_CMD=%~dp0.node\npm.cmd"
if exist "%~dp0.node\node.exe" call :prepend_portable_node
pushd "%FE_DIR%"
call "%NPM_CMD%" install
set "NPM_ERR=%ERRORLEVEL%"
popd
if not "%NPM_ERR%"=="0" (
    echo       [FAIL] npm install failed on retry with exit code %NPM_ERR%.
    goto :fail_exit
)
if not exist "%FE_DIR%\node_modules\.bin\vite.cmd" (
    echo       [FAIL] frontend\node_modules\.bin\vite.cmd was not found after npm install retry.
    goto :fail_exit
)

:frontend_install_done
echo       [DONE] Frontend packages installed

:frontend_ready
set "STATUS_FRONTEND=OK"

:: ------------------------------------------------------------
:: [7/7] Port Check, Desktop Shortcut & Launching Swing Desk
:: ------------------------------------------------------------
echo.
title Swing Desk Setup - [7/7] Creating Desktop shortcut ^& launching Swing Desk
echo [7/7] Creating Desktop shortcut ^& launching Swing Desk...

set "PORT_BUSY=0"
netstat -ano 2>nul | findstr /R /C:":8000 .*LISTENING" /C:":5173 .*LISTENING" >nul 2>&1
if not errorlevel 1 set "PORT_BUSY=1"
if "%PORT_BUSY%"=="0" goto :create_shortcut

echo       [!] Port 8000 or 5173 is currently in use.
set "STOP_EXISTING="
set /p "STOP_EXISTING=Stop existing Swing Desk windows now via stop.bat? [Y/N]: "
if /i "%STOP_EXISTING%"=="Y" call "%REPO_ROOT%\stop.bat"

:create_shortcut
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $d=$ws.SpecialFolders('Desktop'); $s=$ws.CreateShortcut((Join-Path $d 'Swing Desk.lnk')); $s.TargetPath=(Join-Path $env:REPO_ROOT 'start.bat'); $s.WorkingDirectory=$env:REPO_ROOT; $s.Save()" >nul 2>&1
if errorlevel 1 (
    set "STATUS_SHORTCUT=SKIPPED"
    echo       [SKIPPED] Desktop shortcut blocked by system policy
) else (
    set "STATUS_SHORTCUT=OK"
    echo       [DONE] Desktop shortcut created: Swing Desk
)

echo.
echo ============================================================
echo   Swing Desk Setup Checklist Summary
echo ============================================================
echo   [%STATUS_PY%]       Python (%PY_VER%)
echo   [%STATUS_NODE%]       Node.js %NODE_VER% + npm %NPM_VER%
echo   [%STATUS_VCREDIST%]       Microsoft VC++ Runtime (x64)
echo   [%STATUS_VENV%]       Backend .venv ^& Python packages
echo   [%STATUS_FRONTEND%]       Frontend node_modules
echo   [%STATUS_SHORTCUT%]       Desktop Shortcut (Swing Desk)
echo ============================================================
echo.

if /I "%~1"=="--no-launch" exit /b 0
if "%NO_LAUNCH%"=="1" exit /b 0
if "%SWING_DESK_LAUNCHED_FROM_START%"=="1" exit /b 0

echo Opening Swing Desk in 3 seconds...
timeout /t 3 /nobreak >nul
call "%~dp0start.bat"
exit /b %ERRORLEVEL%

:: ============================================================
:: Subroutines
:: ============================================================

:require_online
if "%IS_ONLINE%"=="1" exit /b 0
echo       [FAIL] Offline: internet connection is required to download %~1.
echo              Please connect to the internet and double-click setup.bat again.
exit /b 1

:download_file
set "DL_URL=%~1"
set "DL_OUT=%~2"
where curl.exe >nul 2>&1
if errorlevel 1 goto :download_powershell
curl.exe -L --progress-bar -f -o "%DL_OUT%" "%DL_URL%"
if not errorlevel 1 exit /b 0
echo       [!] curl.exe download failed; falling back to PowerShell...

:download_powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -Uri $env:DL_URL -OutFile $env:DL_OUT -UseBasicParsing; exit 0 } catch { exit 1 }"
exit /b %ERRORLEVEL%

:refresh_path
for /f "usebackq tokens=*" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')" 2^>nul`) do (
    if not "%%P"=="" set "PATH=%%P"
)
goto :eof

:detect_python
set "PYTHON_EXE="
set "PY_VER="
python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if errorlevel 1 goto :detect_py_launcher
for /f "usebackq delims=" %%E in (`python -c "import sys; print(sys.executable)" 2^>nul`) do (
    if exist "%%E" set "PYTHON_EXE=%%E"
)
if defined PYTHON_EXE goto :read_py_ver

:detect_py_launcher
py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if errorlevel 1 goto :detect_py_paths
for /f "usebackq delims=" %%E in (`py -3 -c "import sys; print(sys.executable)" 2^>nul`) do (
    if exist "%%E" set "PYTHON_EXE=%%E"
)
if defined PYTHON_EXE goto :read_py_ver

:detect_py_paths
for %%C in (
    "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
    "%ProgramFiles%\Python313\python.exe"
    "%ProgramFiles%\Python312\python.exe"
    "%ProgramFiles%\Python311\python.exe"
) do (
    if not defined PYTHON_EXE if exist "%%~C" call :try_py_candidate "%%~C"
)
if defined PYTHON_EXE goto :read_py_ver
goto :eof

:try_py_candidate
"%~1" -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if not errorlevel 1 set "PYTHON_EXE=%~1"
goto :eof

:read_py_ver
for /f "usebackq delims=" %%V in (`"%PYTHON_EXE%" -c "import platform; print(platform.python_version())" 2^>nul`) do (
    set "PY_VER=%%V"
)
if not defined PY_VER set "PY_VER=3.12+"
goto :eof

:detect_node
set "NODE_EXE="
set "NODE_VER="
set "NPM_CMD="
set "NPM_VER="

:: 1. Prefer existing portable .node\ (>= 20) if present
if not exist "%~dp0.node\node.exe" goto :detect_system_node
if not exist "%~dp0.node\npm.cmd" goto :detect_system_node
"%~dp0.node\node.exe" -e "const v=parseInt(process.versions.node.split('.')[0],10); process.exit(v>=20?0:1)" >nul 2>&1
if errorlevel 1 goto :detect_system_node
set "PATH=%~dp0.node;%PATH%"
set "NODE_EXE=%~dp0.node\node.exe"
set "NPM_CMD=%~dp0.node\npm.cmd"
goto :read_node_ver

:detect_system_node
node -e "const v=parseInt(process.versions.node.split('.')[0],10); process.exit(v>=20?0:1)" >nul 2>&1
if errorlevel 1 goto :detect_node_paths
for /f "usebackq delims=" %%E in (`where node.exe 2^>nul`) do (
    if not defined NODE_EXE call :try_node_candidate "%%E"
)
if defined NODE_EXE (
    for /f "usebackq delims=" %%E in (`where npm.cmd 2^>nul`) do (
        if not defined NPM_CMD call :try_npm_candidate "%%E"
    )
)
if defined NODE_EXE if defined NPM_CMD goto :read_node_ver

:detect_node_paths
set "NODE_EXE="
set "NPM_CMD="
if exist "%ProgramFiles%\nodejs\node.exe" call :try_node_candidate "%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" call :try_node_candidate "%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE goto :eof

for %%D in ("%NODE_EXE%") do (
    if exist "%%~dpDnpm.cmd" call :try_npm_candidate "%%~dpDnpm.cmd"
)
if not defined NPM_CMD (
    set "NODE_EXE="
    goto :eof
)

:read_node_ver
for %%D in ("%NPM_CMD%") do set "PATH=%%~dpD;%PATH%"
for /f "usebackq delims=" %%V in (`"%NODE_EXE%" -v 2^>nul`) do set "NODE_VER=%%V"
for /f "usebackq delims=" %%V in (`call "%NPM_CMD%" -v 2^>nul`) do set "NPM_VER=%%V"
goto :eof

:try_node_candidate
"%~1" -e "const v=parseInt(process.versions.node.split('.')[0],10); process.exit(v>=20?0:1)" >nul 2>&1
if not errorlevel 1 set "NODE_EXE=%~1"
goto :eof

:try_npm_candidate
call "%~1" -v >nul 2>&1
if not errorlevel 1 set "NPM_CMD=%~1"
goto :eof

:prepend_portable_node
set "PATH=%~dp0.node;%PATH%"
goto :eof

:check_vcredist
reg query "HKLM\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" /v Installed 2>nul | findstr /R /C:"0x1" >nul 2>&1
exit /b %ERRORLEVEL%

:fail_exit
title Swing Desk Setup - FAILED
echo.
echo ============================================================
echo   Swing Desk Setup Checklist Summary
echo ============================================================
echo   [%STATUS_PY%]       Python
echo   [%STATUS_NODE%]       Node.js + npm
echo   [%STATUS_VCREDIST%]       Microsoft VC++ Runtime (x64)
echo   [%STATUS_VENV%]       Backend .venv ^& Python packages
echo   [%STATUS_FRONTEND%]       Frontend node_modules
echo   [%STATUS_SHORTCUT%]       Desktop Shortcut
echo ============================================================
echo.
echo [FAIL] Setup could not complete. Review the error above and double-click setup.bat to retry.
pause
exit /b 1
