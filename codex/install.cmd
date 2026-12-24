@echo off
setlocal
pushd "%~dp0" || exit /b 1
python.exe -B -X utf8 -c "import tomllib" >nul 2>&1
if errorlevel 1 (
  echo Python 3.11 or later is required.
  popd
  exit /b 1
)
python.exe -B -X utf8 install-global.py %*
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" exit /b %rc%
echo Done. Use a new Codex session for updated tools.
exit /b 0
