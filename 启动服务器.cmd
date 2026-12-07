@echo off
chcp 936 >nul 2>nul
setlocal
title 雅思陪练 - 本地服务器
cd /d "%~dp0"
set "PORT=8080"
set "APPURL=/AI陪练/"
set "APPURL_ENC=/AI%%E9%%99%%AA%%E7%%BB%%83/"

echo.
echo ==============================================
echo   雅思陪练 · 本地服务器
echo ==============================================
echo   页面地址后面要带 %APPURL%
echo   （音频路径是 ../资料/01-听力/...，服务根目录必须是 G:\英语）
echo.

where node >nul 2>nul
if not errorlevel 1 goto :use_node

where py >nul 2>nul
if not errorlevel 1 goto :use_py

where python >nul 2>nul
if not errorlevel 1 goto :use_python

echo [提示] 没找到 Node.js / Python，改用 Windows 自带的 PowerShell 启动...
start "雅思陪练-服务" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" %PORT%
timeout /t 2 >nul
start "" "http://localhost:%PORT%%APPURL_ENC%?t=%RANDOM%"
goto :done

:use_node
echo 检测到 Node.js，正在启动...
echo.
start "" "http://localhost:%PORT%%APPURL_ENC%?t=%RANDOM%"
node "%~dp0server.js" %PORT%
goto :done

:use_py
set "PY=py -3"
goto :run_python

:use_python
set "PY=python"

:run_python
echo 检测到 Python，正在启动...
cd /d "%~dp0.."
set "LANIP="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress"`) do set "LANIP=%%i"
echo.
echo ==============================================
echo   电脑打开：http://localhost:%PORT%%APPURL%
if defined LANIP echo   手机打开：http://%LANIP%:%PORT%%APPURL%
if not defined LANIP echo   手机地址：没检测到局域网 IP，用 ipconfig 看一下本机 IPv4
echo   （手机和电脑要连同一个 Wi-Fi）
echo   关闭这个窗口 = 停止服务
echo ==============================================
echo.
start "" "http://localhost:%PORT%%APPURL_ENC%?t=%RANDOM%"
%PY% -m http.server %PORT% --bind 0.0.0.0
goto :done

:done
echo.
echo 服务器已停止。可以关闭这个窗口了。
pause
