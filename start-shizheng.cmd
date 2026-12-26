@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -WindowStyle Hidden -Command "try { Invoke-WebRequest -Uri 'http://localhost:4173/' -UseBasicParsing -TimeoutSec 1 | Out-Null } catch { Start-Process -FilePath 'node' -ArgumentList 'server.mjs' -WorkingDirectory '%~dp0' -WindowStyle Hidden }; Start-Sleep -Milliseconds 900; Start-Process 'http://localhost:4173/'"
