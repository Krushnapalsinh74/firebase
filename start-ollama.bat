@echo off
title Ollama Local AI Server (Port 11434 - GTX 1050 GPU)
color 0B

echo ===================================================
echo     Starting Ollama Local AI Server (Port 11434)
echo     Hardware: NVIDIA GeForce GTX 1050 (Vulkan GPU Accel)
echo     Models Available: deepseek-r1:1.5b / qwen2.5:3b
echo ===================================================
echo.

set PATH=%LOCALAPPDATA%\Programs\Ollama;%PATH%
set OLLAMA_LLM_LIBRARY=vulkan
set OLLAMA_ORIGINS=*
set OLLAMA_DEBUG=1

echo Starting Ollama on http://127.0.0.1:11434 ...
echo You will see all real-time logs below when the Admin Panel generates questions.
echo.

ollama serve

pause
