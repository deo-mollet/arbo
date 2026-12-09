@echo off
rem Lance Arbo sur Windows : double-clic, ou .\arbo.cmd dans un terminal.
rem Si Node.js 22+ manque, installe d'abord la version LTS officielle, puis ouvre Arbo dans une nouvelle fenetre.
setlocal
call :check && goto run

echo Node.js 22 ou plus recent est introuvable : installation de la version LTS.
echo Windows va demander l'autorisation d'installer Node.js : accepte.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; $v=((Invoke-RestMethod https://nodejs.org/dist/index.json) | Where-Object lts | Select-Object -First 1).version; if(-not $v){throw 'version LTS introuvable'}; $a=if($env:PROCESSOR_ARCHITECTURE -eq 'ARM64'){'arm64'}else{'x64'}; $f=Join-Path $env:TEMP ('node-'+$v+'-'+$a+'.msi'); Write-Host ('Telechargement de Node.js '+$v+'...'); Invoke-WebRequest ('https://nodejs.org/dist/'+$v+'/node-'+$v+'-'+$a+'.msi') -OutFile $f -UseBasicParsing; $p=Start-Process msiexec.exe -ArgumentList ('/i '+[char]34+$f+[char]34+' /passive') -Wait -PassThru -Verb RunAs; exit [int]($p.ExitCode -notin 0,3010)"
if errorlevel 1 goto failed
rem This window still has the old PATH: add the new Node.js, which the new window inherits.
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :check || goto failed
echo Node.js est installe. Arbo s'ouvre dans une nouvelle fenetre.
start "Arbo" cmd /k node "%~dp0arbo.js" %*
exit /b 0

:run
node "%~dp0arbo.js" %*
if errorlevel 1 ( echo. & pause )
exit /b

:failed
echo.
echo L'installation de Node.js a echoue. Installe-le depuis https://nodejs.org puis relance arbo.cmd.
start "" "https://nodejs.org/fr/download"
pause
exit /b 1

:check
where node >nul 2>nul || exit /b 1
node -e "process.exit(+(process.versions.node.split('.')[0] < 22))"
exit /b
