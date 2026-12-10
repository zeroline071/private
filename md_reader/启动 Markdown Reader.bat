@echo off
rem Markdown Reader launcher.
rem Starts the local server (hidden) and opens a borderless Edge/Chrome window.
rem Accepts an optional .md file path as the first argument.
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH. Please install Node.js first.
  echo Download: https://nodejs.org/
  pause
  exit /b 1
)

if "%~1"=="" (
  wscript "%~dp0launch.vbs"
) else (
  wscript "%~dp0launch.vbs" "%~1"
)
endlocal
