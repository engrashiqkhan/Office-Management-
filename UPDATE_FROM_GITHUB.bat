@echo off
cd /d "%~dp0"
title Office Management - Auto Update from GitHub
echo ================================================================
echo   Office Management - Safe GitHub Updater (Zero Data Loss)
echo ================================================================
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Git is not installed on this PC.
  echo Install Git from https://git-scm.com/download/win and re-run.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required.
  echo Install Node.js 22 LTS from https://nodejs.org/ and re-run.
  pause
  exit /b 1
)

if not exist ".git" (
  echo [ERROR] This folder is not connected to GitHub yet.
  echo Run this once in the parent folder:
  echo   git clone https://github.com/engrashiqkhan/Office-Management-.git
  echo Then use UPDATE_FROM_GITHUB.bat inside Office-Management- forever.
  pause
  exit /b 1
)

echo [1/4] Checking for new updates on GitHub...
git fetch origin
if errorlevel 1 goto :err

for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%b"
for /f "delims=" %%c in ('git rev-list --count HEAD..origin/%BRANCH%') do set "BEHIND=%%c"

echo Current branch: %BRANCH%
echo New commits available: %BEHIND%
if "%BEHIND%"=="0" (
  echo.
  echo Already up to date! Nothing new to download.
  pause
  exit /b 0
)

echo.
echo [2/4] Pulling only updated files from GitHub...
git pull --ff-only origin %BRANCH%
if errorlevel 1 goto :err

echo.
echo [3/4] Updating packages (if changed)...
call npm install --legacy-peer-deps --no-audit --no-fund --loglevel=error
if errorlevel 1 goto :err

echo.
echo [4/4] Rebuilding Office Management app...
call npm run build:desktop
if errorlevel 1 goto :err

echo.
echo ================================================================
echo   UPDATE COMPLETE! Your database and documents were NOT touched.
echo   - If you run the Windows .exe installer, run BUILD_WINDOWS_EXE.bat
echo     next to generate the updated Setup .exe.
echo   - If you run locally via npm/server, just restart the app now.
echo ================================================================
pause
exit /b 0

:err
echo.
echo [ERROR] Update failed. Close any running Office Management window and try again.
pause
exit /b 1
