@echo off
title Sanctuary OS — Disposable Windows Sandbox (.wsb) Lab
echo ===================================================================
echo   Sanctuary OS — Disposable Windows Sandbox (.wsb) Smoke-Test Lab
echo ===================================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch-windows-sandbox.ps1" %*
if %ERRORLEVEL% NEQ 0 (
    echo.
    pause
)
