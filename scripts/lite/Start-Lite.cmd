@echo off
setlocal
"%~dp0Lite.exe"
set "result=%errorlevel%"
if "%result%"=="0" exit /b 0
echo.
echo TimelineDeck Lite exited with error %result%.
echo If Lite did not start, extract the whole ZIP and check both runtimes.
echo Windows App Runtime 1.8 for your CPU
echo https://learn.microsoft.com/windows/apps/windows-app-sdk/downloads
echo Microsoft Edge WebView2 Evergreen Runtime
echo https://developer.microsoft.com/microsoft-edge/webview2/
pause
exit /b %result%
