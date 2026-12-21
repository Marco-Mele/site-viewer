@echo off
rem Runs Site Viewer from source (requires Python 3.9+).
rem Drop an .html file or a site folder on this file, or double-click it to pick one.
setlocal
cd /d "%~dp0"

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY (
  where python >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo.
  echo   Python 3 was not found.
  echo   Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
  echo.
  pause
  exit /b 1
)

title Site Viewer
%PY% viewer.py %*
if errorlevel 1 pause
