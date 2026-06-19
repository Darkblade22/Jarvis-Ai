# J.A.R.V.I.S. — голосовой ассистент

Локальный голосовой ассистент в стиле J.A.R.V.I.S. для macOS. Полностью работает офлайн.

## Как устроено
- **Распознавание речи (STT):** OpenAI Whisper (`medium`, русский)
- **Мозг (LLM):** Ollama `qwen3.5:9b` (локально, `think:false` для скорости)
- **Голос (TTS):** Piper, голос `ru_RU-dmitri-medium`
- Активация по слову **«Джарвис»**, непрерывный диалог, обращение «сэр»

## Возможности
- Открытие приложений: «Джарвис, открой Сафари / Телеграм / браузер»
- Управление: громкость, блокировка экрана, сон, скриншот, заряд батареи
- Музыка: пауза / следующий трек / «включи песню …»
- Инфо: время, дата, погода
- Таймер: «поставь таймер на 5 минут»
- Поиск: «найди …»
- Агент: «выполни …» — ИИ сам формирует и (после подтверждения голосом) выполняет команду

## Установка

```sh
# 1. Зависимости Python
pip3 install openai-whisper piper-tts sounddevice scipy requests numpy

# 2. Ollama + модель (https://ollama.com)
ollama pull qwen3.5:9b

# 3. Голос Piper (русский, ~63 МБ) — модели в git не хранятся
BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium"
curl -L -o ru_RU-dmitri-medium.onnx      "$BASE/ru_RU-dmitri-medium.onnx"
curl -L -o ru_RU-dmitri-medium.onnx.json "$BASE/ru_RU-dmitri-medium.onnx.json"
```

## Запуск
```sh
python3 jarvis_voice.py
```
Скажи «Джарвис, …». Выход — Ctrl+C.

## Настройки (в начале `jarvis_voice.py`)
- `DEBUG` — печать распознанного текста и уровня микрофона
- `LLM_MODEL` — модель Ollama (`qwen3.5:9b` / `qwen3.5:4b` для скорости)
- модель Whisper — `medium` (точнее) или `small` (быстрее)
