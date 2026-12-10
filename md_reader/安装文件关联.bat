@echo off
rem Register .md / .markdown to open with Markdown Reader (current user, no admin).
setlocal
cd /d "%~dp0"

set "APP=%~dp0"
set "LAUNCHER=%APP%launch.vbs"
set "PROGID=MDReader.MarkdownFile"

if not exist "%LAUNCHER%" (
  echo [ERROR] launch.vbs not found in: %APP%
  pause
  exit /b 1
)

echo Registering Markdown Reader file association...
echo.

reg add "HKCU\Software\Classes\%PROGID%" /ve /d "Markdown Document" /f >nul
reg add "HKCU\Software\Classes\%PROGID%\DefaultIcon" /ve /d "\"%APP%assets\md.ico\",0" /f >nul
reg add "HKCU\Software\Classes\%PROGID%\shell\open\command" /ve /d "\"%SystemRoot%\System32\wscript.exe\" \"%LAUNCHER%\" \"%%1\"" /f >nul

reg add "HKCU\Software\Classes\.md" /ve /d "%PROGID%" /f >nul
reg add "HKCU\Software\Classes\.md" /v "Content Type" /d "text/markdown" /f >nul
reg add "HKCU\Software\Classes\.md\OpenWithProgids" /v "%PROGID%" /d "" /f >nul

reg add "HKCU\Software\Classes\.markdown" /ve /d "%PROGID%" /f >nul
reg add "HKCU\Software\Classes\.markdown" /v "Content Type" /d "text/markdown" /f >nul
reg add "HKCU\Software\Classes\.markdown\OpenWithProgids" /v "%PROGID%" /d "" /f >nul

rem Refresh Explorer associations.
ie4uinit.exe -show >nul 2>nul

echo Done. .md / .markdown now open with Markdown Reader.
echo If it does not take effect immediately, sign out once or restart Explorer.
echo.
pause
endlocal
