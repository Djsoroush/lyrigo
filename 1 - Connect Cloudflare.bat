@echo off
title Lyrigo - Connect Cloudflare
cd /d "%~dp0"
echo.
echo  A browser window will open. Click "Allow" to connect this computer to your Cloudflare account.
echo.
call npx --yes wrangler@latest login
echo.
echo  Finished. You can close this window and run "2 - Put Lyrigo online.bat".
pause
