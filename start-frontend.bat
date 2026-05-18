@echo off
echo Starting FoldLens Frontend...
cd /d "%~dp0frontend"
npm install --silent
npm run dev
