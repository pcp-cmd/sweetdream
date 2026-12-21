@echo off
setlocal
pushd "%~dp0" || exit /b 1
python.exe -B -X utf8 -c "import tomllib" >nul 2>&1
if errorlevel 1 (
  echo Python 3.11 or later is required.
  popd
  exit /b 1
)
if /I "%~1"=="--uninstall" goto setup
if exist "SweetDream-Codex\node_modules\@obelisk-apps\cli\dist\cli\src\obelisk.js" goto setup
where.exe npm.cmd >nul 2>&1
if errorlevel 1 goto setup
pushd SweetDream-Codex
call npm.cmd install --include=optional --ignore-scripts --no-audit --no-fund --no-save
if errorlevel 1 echo Optional organizer unavailable. Research and sync can still run.
popd
:setup
python.exe -B -X utf8 install-global.py %*
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" exit /b %rc%
echo Done. Use a new Codex session for updated tools.
exit /b 0
