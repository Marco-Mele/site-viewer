@echo off
rem Adds "Site Viewer" to the Explorer "Send to" menu:
rem right-click an .html file -> Send to -> Site Viewer.
rem To remove it, delete the shortcut from the folder opened by   shell:sendto
rem Place this file next to "Site Viewer.exe" before running it.
setlocal
cd /d "%~dp0"

set "EXE=%~dp0Site Viewer.exe"
if not exist "%EXE%" set "EXE=%~dp0dist\Site Viewer.exe"
if not exist "%EXE%" (
  echo.
  echo   "Site Viewer.exe" not found next to this file or in dist\.
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$dest = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\Windows\SendTo\Site Viewer.lnk';" ^
  "$link = (New-Object -ComObject WScript.Shell).CreateShortcut($dest);" ^
  "$link.TargetPath = '%EXE%';" ^
  "$link.WorkingDirectory = '%~dp0';" ^
  "$link.Description = 'Side-by-side mobile and desktop preview';" ^
  "$link.Save();" ^
  "Write-Host ''; Write-Host ('  Done: ' + $dest)"

echo.
echo   Now: right-click an .html file - Send to - Site Viewer
echo.
pause
