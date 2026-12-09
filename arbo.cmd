@echo off
rem Arbo pour Windows. Double-clique ce fichier, ou dans un terminal :
rem   arbo.cmd                      (questions une a une)
rem   arbo.cmd host <dossier>       arbo.cmd join <ip:port> <dossier> --name Bob --code ...
setlocal

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js n'est pas installe sur cet ordinateur. Arbo en a besoin.
  echo.
  echo   1. Installe la version "LTS" depuis la page qui va s'ouvrir.
  echo   2. Ferme cette fenetre, puis relance arbo.cmd.
  echo.
  start "" "https://nodejs.org/fr/download"
  pause
  exit /b 1
)

node "%~dp0bin\arbo.js" %*
if errorlevel 1 (
  echo.
  pause
)
