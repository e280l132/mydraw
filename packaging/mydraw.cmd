@echo off
rem `mydraw` command of the installed Windows app (resources\bin\mydraw.cmd; the Set up window puts
rem this folder on the user PATH). Runs bin\mydraw.mjs with the apps own mydraw.exe in Node mode, so
rem no Node install is needed. See bin\mydraw.mjs and packaging/mydraw (the Mac twin).
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\mydraw.exe" "%~dp0mydraw.mjs" %*
exit /b %ERRORLEVEL%
