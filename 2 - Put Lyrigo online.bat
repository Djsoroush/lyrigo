@echo off
title Lyrigo - Put online
cd /d "%~dp0"
echo.
if exist ".gemini-key" (
  echo  Step 1 of 2: Saving your Gemini key as a private Cloudflare secret...
  type ".gemini-key" | npx --yes wrangler@latest pages secret put GEMINI_KEY --project-name lyrigo
)
echo.
echo  Step 2 of 2: Uploading Lyrigo...
call npx --yes wrangler@latest pages deploy ./public --project-name lyrigo --branch main --commit-dirty=true
echo.
echo  Done! Lyrigo is updated at https://lyrigo.pages.dev
echo  On your iPhone: close Lyrigo completely and open it again.
echo.
pause
