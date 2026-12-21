@echo off
rem Builds "dist\Site Viewer.exe" with PyInstaller.
rem PyInstaller is installed automatically the first time.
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

echo.
echo   [1/3] Checking PyInstaller...
%PY% -m PyInstaller --version >nul 2>nul
if errorlevel 1 (
  echo         not found, installing it ^(first time only^)
  %PY% -m pip install --upgrade pyinstaller
  if errorlevel 1 (
    echo   Installation failed. Check your internet connection.
    pause
    exit /b 1
  )
)

echo   [2/3] Drawing the icon...
%PY% "%~dp0scripts\make_icon.py"

echo   [3/3] Building the executable ^(about a minute^)...
taskkill /F /IM "Site Viewer.exe" >nul 2>nul
%PY% -m PyInstaller --noconfirm --onefile --windowed ^
  --name "Site Viewer" ^
  --icon "%~dp0icon.ico" ^
  --add-data "%~dp0ui;ui" ^
  --add-data "%~dp0icon.ico;." ^
  --hidden-import tkinter ^
  --hidden-import tkinter.filedialog ^
  --hidden-import tkinter.messagebox ^
  --distpath "%~dp0dist" ^
  --workpath "%~dp0build" ^
  --specpath "%~dp0build" ^
  "%~dp0viewer.py"

if errorlevel 1 (
  echo.
  echo   Build failed.
  pause
  exit /b 1
)

echo.
echo   Done: "dist\Site Viewer.exe"
echo   Drop an .html file on it to try it out.
echo.
if not defined CI pause
