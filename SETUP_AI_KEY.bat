@echo off
setlocal EnableDelayedExpansion
title Office Management - 1-Click Free AI Setup

echo ================================================================
echo   Office Management - Easy Free Gemini AI Setup (1-Time Only)
echo   Developed by Engr Ashiq Khan
echo ================================================================
echo.
echo Step 1: We will open Google AI Studio in your browser.
echo         Sign in with your Gmail (e.g. ashiq.esopbd@gmail.com),
echo         click "Create API key", and COPY the key.
echo.
echo Step 2: Come back to this window, right-click to PASTE the key,
echo         and press ENTER.
echo.
echo   (Your key stays private on THIS computer only — never uploaded.)
echo.
set /p OPEN_BROWSER="Open Google AI Studio in browser now? (Y/N, default Y): "
if /I not "%OPEN_BROWSER%"=="N" (
  start "" "https://aistudio.google.com/apikey"
)

echo.
set "AI_KEY="
set /p AI_KEY="Paste your Gemini API key and press Enter: "

if "%AI_KEY%"=="" (
  echo.
  echo [CANCELLED] No key entered. Nothing was changed.
  pause
  exit /b 1
)

rem Strip surrounding quotes or accidental spaces
set "AI_KEY=%AI_KEY:"=%"
set "AI_KEY=%AI_KEY: =%"

set "TARGET_DIR=%APPDATA%\OfficeManagement"
set "ENV_FILE=%TARGET_DIR%\.env"
set "TMP_FILE=%TARGET_DIR%\.env.tmp"

if not exist "%TARGET_DIR%" mkdir "%TARGET_DIR%"

if exist "%ENV_FILE%" (
  findstr /V /B /I "GEMINI_API_KEY=" "%ENV_FILE%" > "%TMP_FILE%"
) else (
  type nul > "%TMP_FILE%"
)

>> "%TMP_FILE%" echo GEMINI_API_KEY=%AI_KEY%
move /Y "%TMP_FILE%" "%ENV_FILE%" >nul

echo.
echo ================================================================
echo   SUCCESS! Free Gemini AI key saved safely on this PC:
echo   %ENV_FILE%
echo.
echo   Next Step:
echo   Close Office Management completely, then open it again.
echo   AI OCR, AI Drafts, and Smart Features will start working!
echo ================================================================
pause
exit /b 0
