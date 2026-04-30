@echo off
chcp 65001 >nul
title OA工作台

REM 使用当前目录
cd /d "%~dp0"

REM 检查端口
netstat -ano | findstr ":4000 " >nul
if %errorlevel% equ 0 (
    echo [检测] 服务已在运行
    goto openBrowser
)

REM 有效的后台启动方案
echo [启动] 正在启动服务...
setlocal enabledelayedexpansion
for /f "tokens=*" %%i in ('dir /b %windir%\system32\cmd.exe') do (
    start "" "%windir%\system32\cmd.exe" /c "cd /d %~dp0 && node server.js >> server.log 2>&1"
)
endlocal

REM 等待服务启动
echo [等待] 等待服务启动...
timeout /t 3 /nobreak >nul

:openBrowser
echo [打开] 正在打开浏览器...
start http://localhost:4000/

echo.
echo ================================
echo   OA工作台已启动！
echo   访问: http://localhost:4000/
echo ================================
echo   日志位置: %~dp0server.log
echo   不要关闭CMD窗口（服务在运行中）
echo ================================
pause
