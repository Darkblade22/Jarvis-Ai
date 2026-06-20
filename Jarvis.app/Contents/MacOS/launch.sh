#!/bin/bash
# J.A.R.V.I.S. — запуск как macOS desktop приложение (через Electron)

# В GUI окружении PATH может быть неполным
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# Находим node
NODE_BIN=$(which node 2>/dev/null)
if [ -z "$NODE_BIN" ]; then
    for dir in "$HOME/.nvm/versions/node/"*; do
        if [ -f "$dir/bin/node" ]; then
            NODE_BIN="$dir/bin/node"
            export PATH="$dir/bin:$PATH"
            break
        fi
    done
fi

JARVIS_DIR="$(dirname "$(dirname "$(dirname "$0")")")"

# Если запущены из /Applications — ищем реальную директорию проекта
if [ ! -f "$JARVIS_DIR/package.json" ]; then
    for path in \
        "$HOME/Documents/CODING/01. MY PROJECT/Jarvis" \
        "$HOME/Jarvis" \
        "$HOME/Projects/Jarvis" \
        "$HOME/Developer/Jarvis"; do
        if [ -f "$path/package.json" ]; then
            JARVIS_DIR="$path"
            break
        fi
    done
fi

cd "$JARVIS_DIR" || exit 1

# Проверка
if [ -z "$NODE_BIN" ]; then
    osascript -e 'display dialog "Node.js не установлен. Установите: brew install node" with title "J.A.R.V.I.S." buttons {"OK"} default button 1' 2>/dev/null
    exit 1
fi

# Очистка зависших процессов
for port in 3000 9100 9101; do
    PIDS=$(lsof -ti:$port 2>/dev/null)
    if [ -n "$PIDS" ]; then
        echo "$PIDS" | xargs kill -9 2>/dev/null
    fi
done
sleep 1

# Запуск Ollama если не запущена
if ! curl -s http://localhost:11434/api/tags &> /dev/null; then
    open -a Ollama 2>/dev/null
    sleep 5
fi

# Путь к Electron
ELECTRON_BIN="$JARVIS_DIR/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"

if [ -x "$ELECTRON_BIN" ]; then
    # Запуск через Electron (открывает отдельное окно)
    exec "$ELECTRON_BIN" "$JARVIS_DIR"
else
    # Fallback: сервер + браузер
    "$NODE_BIN" index.js > .jarvis.log 2>&1 &
    echo $! > .jarvis.pid
    sleep 8
    open "http://localhost:3000"
fi
