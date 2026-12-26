@echo off
cd /d "%~dp0"
title Office Management - Build Windows EXE Installer
echo ================================================================
echo   Office Management - Windows Desktop Installer (.exe) Builder
echo   Developed by Engr Ashiq Khan
echo ================================================================
echo.

set "CSC_IDENTITY_AUTO_DISCOVERY=false"
set "ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required on this build PC.
  echo Please install Node.js 22 LTS from https://nodejs.org/ and re-run this file.
  pause
  exit /b 1
)

echo Node version:
call node -v
echo.

echo [1/4] Checking dependencies...
call npm install --legacy-peer-deps --no-audit --no-fund --loglevel=error
if errorlevel 1 goto :err

echo [2/4] Installing Electron desktop builder tools...
call npm install -D electron electron-builder --no-save --legacy-peer-deps --no-audit --no-fund --loglevel=error
if errorlevel 1 goto :err

echo [3/4] Building Web UI and standalone Server bundle...
call npm run build:desktop
if errorlevel 1 goto :err

if not exist "dist\index.html" (
  echo [ERROR] dist\index.html was not generated.
  goto :err
)
if not exist "dist-server\server.cjs" (
  echo [ERROR] dist-server\server.cjs was not generated.
  goto :err
)

echo [4/4] Packaging Windows Installer (.exe)...
call npx --no-install electron-builder --config electron-builder.yml --win nsis --x64 --publish never
if errorlevel 1 goto :err

echo.
echo ================================================================
echo   SUCCESS! Your Windows installer is ready inside the "release" folder:
echo   release\OfficeManagement-Setup-2.0.0.exe
echo.
echo   SAFE UPDATE GUARANTEE:
echo   - Live DB stays in %%APPDATA%%\OfficeManagement\data\
echo   - Docs & snapshots stay in your Google Drive synced Management folder
echo   - Installing a newer .exe updates ONLY the app code (zero data loss)
echo ================================================================
pause
exit /b 0

:err
echo.
echo [ERROR] Build failed.
echo Please close any running "Office Management" window, copy the [ERROR] lines above, and share them.
pause
exit /b 1
