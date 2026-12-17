@echo off
setlocal
cd /d "%~dp0.."
node scripts\dev-setup.js %*
exit /b %errorlevel%
