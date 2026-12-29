@echo off
title MotoKLog - Rotas + MotoKGestao
cd /d "%~dp0"

echo =====================================================================
echo    MOTOKLOG  -  Roteirizador ilimitado + MotoKGestao
echo    Painel: http://localhost:3016
echo =====================================================================
echo.

set "NODE_EXE=%~dp0bin\node.exe"
if exist "%NODE_EXE%" goto :START_APP

where node >nul 2>&1
if %errorlevel% neq 0 goto :NO_NODE
set "NODE_EXE=node"

:START_APP
echo Iniciando... o navegador abrira automaticamente.
echo [ATENCAO] Mantenha esta janela aberta enquanto estiver usando o sistema.
echo.
set OPEN_BROWSER=1
"%NODE_EXE%" server.js
if %errorlevel% neq 0 (
  echo.
  echo [AVISO] O servidor foi encerrado com codigo: %errorlevel%
  pause
)
exit /b 0

:NO_NODE
echo [ERRO] Node.js nao encontrado. Instale em https://nodejs.org
pause
exit /b 1
