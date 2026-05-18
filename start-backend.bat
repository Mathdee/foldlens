@echo off
echo Starting FoldLens Backend...
cd /d "%~dp0backend"
pip install -r requirements.txt --quiet
uvicorn main:app --reload --port 8001
