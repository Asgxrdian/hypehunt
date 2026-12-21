@echo off
title HyperHunt Test
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hyperhunt-dev.ps1" %*
if errorlevel 1 pause
