#!/bin/bash
#
# J.A.R.V.I.S. Setup — первичная установка всех зависимостей
# Запуск: bash setup.sh
#

set -e

BOLD="\033[1m"
GREEN="\033[32m"
YELLOW="\033[33m"
RED="\033[31m"
DIM="\033[2m"
RESET="\033[0m"

print_header() {
    echo ""
    echo -e "${BOLD}╔══════════════════════════════════════════╗${RESET}"
    echo -e "${BOLD}║   J.A.R.V.I.S. — Установка зависимостей  ║${RESET}"
    echo -e "${BOLD}╚══════════════════════════════════════════╝${RESET}"
    echo ""
}

print_ok() { echo -e "  ${GREEN}✓${RESET} $1"; }
print_warn() { echo -e "  ${YELLOW}⚠${RESET} $1"; }
print_err() { echo -e "  ${RED}✗${RESET} $1"; }
print_dim() { echo -e "  ${DIM}$1${RESET}"; }

check_cmd() {
    command -v "$1" &> /dev/null
}

print_header

# === Homebrew ===
if ! check_cmd brew; then
    echo -e "  ${YELLOW}Установка Homebrew...${RESET}"
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
else
    print_ok "Homebrew установлен"
fi

# === Node.js ===
if ! check_cmd node; then
    echo -e "  ${YELLOW}Установка Node.js...${RESET}"
    brew install node
    print_ok "Node.js установлен"
else
    print_ok "Node.js $(node --version)"
fi

# === Системные инструменты ===
TOOLS=("sox:аудио запись" "ffmpeg:обработка аудио" "yt-dlp:YouTube субтитры")
for entry in "${TOOLS[@]}"; do
    cmd="${entry%%:*}"
    label="${entry##*:}"
    if ! check_cmd "$cmd"; then
        echo -e "  ${YELLOW}Установка $cmd ($label)...${RESET}"
        brew install "$cmd" 2>/dev/null || true
        if check_cmd "$cmd"; then
            print_ok "$cmd установлен"
        else
            print_warn "$cmd не установлен (опционально)"
        fi
    else
        print_ok "$cmd ($label)"
    fi
done

# === Ollama ===
if ! check_cmd ollama; then
    echo -e "  ${YELLOW}Установка Ollama...${RESET}"
    brew install ollama
    print_ok "Ollama установлен"
else
    print_ok "Ollama $(ollama --version 2>/dev/null || echo 'установлен')"
fi

# Запуск Ollama
if ! curl -s http://localhost:11434/api/tags &> /dev/null; then
    echo -e "  ${YELLOW}Запуск Ollama...${RESET}"
    open -a Ollama 2>/dev/null || ollama serve &> /dev/null &
    sleep 5
fi

if curl -s http://localhost:11434/api/tags &> /dev/null; then
    print_ok "Ollama запущена"
else
    print_warn "Ollama не отвечает (запустите: ollama serve)"
fi

# === Модели Ollama ===
echo ""
echo -e "  ${BOLD}Модели Ollama:${RESET}"

# Основная модель (обязательно)
if curl -s http://localhost:11434/api/tags | grep -q "qwen3.5:9b"; then
    print_ok "qwen3.5:9b (основная LLM)"
else
    echo -e "  ${YELLOW}Загрузка qwen3.5:9b (≈5GB)...${RESET}"
    ollama pull qwen3.5:9b
    print_ok "qwen3.5:9b загружена"
fi

# Опциональные модели
OPTIONAL_MODELS=("llava:7b:Vision" "nomic-embed-text:Embeddings" "qwen2.5-coder:7b:Код-агент")
for entry in "${OPTIONAL_MODELS[@]}"; do
    model="${entry%%:*}"
    label="${entry##*:}"
    if curl -s http://localhost:11434/api/tags | grep -q "$model"; then
        print_ok "$model ($label)"
    else
        echo -e "  ${DIM}Пропуск $model ($label) — установить: ollama pull $model${RESET}"
    fi
done

# === Python пакеты ===
echo ""
echo -e "  ${BOLD}Python пакеты:${RESET}"

if ! python3 -c "import faster_whisper" &> /dev/null; then
    echo -e "  ${YELLOW}Установка faster-whisper (STT)...${RESET}"
    pip3 install faster-whisper 2>/dev/null || true
    if python3 -c "import faster_whisper" &> /dev/null; then
        print_ok "faster-whisper установлен"
    else
        print_warn "faster-whisper не установлен (голос не будет работать)"
    fi
else
    print_ok "faster-whisper (STT)"
fi

if ! python3 -c "import piper" &> /dev/null; then
    echo -e "  ${YELLOW}Установка piper-tts (TTS)...${RESET}"
    pip3 install piper-tts 2>/dev/null || true
    if python3 -c "import piper" &> /dev/null; then
        print_ok "piper-tts установлен"
    else
        print_warn "piper-tts не установлен (TTS будет через macOS say)"
    fi
else
    print_ok "piper-tts (TTS)"
fi

# === Node.js модули ===
echo ""
if [ ! -d "node_modules" ]; then
    echo -e "  ${YELLOW}Установка npm зависимостей...${RESET}"
    npm install
    print_ok "npm зависимости установлены"
else
    print_ok "node_modules/ найдены"
fi

# === Голос Piper (русский) ===
echo ""
if [ ! -f "ru_RU-dmitri-medium.onnx" ]; then
    echo -e "  ${YELLOW}Скачивание голоса Piper (русский, ~60MB)...${RESET}"
    BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium"
    curl -L -o ru_RU-dmitri-medium.onnx "$BASE/ru_RU-dmitri-medium.onnx"
    curl -L -o ru_RU-dmitri-medium.onnx.json "$BASE/ru_RU-dmitri-medium.onnx.json"
    print_ok "Голос Piper загружен"
else
    print_ok "Голос Piper найден"
fi

# === .env ===
if [ ! -f ".env" ] && [ -f ".env.example" ]; then
    cp .env.example .env
    print_ok ".env создан из .env.example"
else
    print_ok ".env найден"
fi

# === Jarvis.app ===
echo ""
echo -e "  ${BOLD}Приложение:${RESET}"
if [ -d "Jarvis.app" ]; then
    chmod +x Jarvis.app/Contents/MacOS/launch.sh
    print_ok "Jarvis.app готов"

    # Копирование в /Applications (опционально)
    if [ ! -d "/Applications/Jarvis.app" ]; then
        echo ""
        read -p "  Скопировать Jarvis.app в /Applications? (y/n) " -n 1 -r
        echo ""
        if [[ $REPLY =~ ^[Yy]$ ]]; then
            cp -R Jarvis.app /Applications/
            print_ok "Jarvis.app скопирован в /Applications"
            print_dim "Теперь можно запускать из Launchpad (F4)"
        fi
    else
        print_ok "Jarvis.app уже в /Applications"
    fi
else
    print_warn "Jarvis.app не найден"
fi

# === Итог ===
echo ""
echo -e "${BOLD}╔══════════════════════════════════════════╗${RESET}"
echo -e "${BOLD}║          Установка завершена!            ║${RESET}"
echo -e "${BOLD}╚══════════════════════════════════════════╝${RESET}"
echo ""
echo -e "  ${GREEN}Запуск:${RESET}"
echo -e "    node jarvis-launcher.js start"
echo ""
echo -e "  ${DIM}Или через приложение:${RESET}"
echo -e "    ${DIM}Двойной клик на Jarvis.app${RESET}"
echo ""
echo -e "  ${DIM}Автозапуск при входе в систему:${RESET}"
echo -e "    ${DIM}node jarvis-launcher.js autostart${RESET}"
echo ""
