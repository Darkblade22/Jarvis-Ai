#!/bin/zsh
# JARVIS TTS — синтез речи через Piper (голос en_GB-alan-medium)
# Использование:
#   ./jarvis.sh "Good evening, sir."        # озвучить и сразу проиграть
#   ./jarvis.sh -o out.wav "Hello there"    # сохранить в файл без проигрывания
cd "$(dirname "$0")"
MODEL="ru_RU-dmitri-medium.onnx"

OUT=""
if [[ "$1" == "-o" ]]; then OUT="$2"; shift 2; fi
TEXT="$*"
[[ -z "$TEXT" ]] && { echo "Использование: $0 [-o out.wav] \"текст\""; exit 1; }

if [[ -n "$OUT" ]]; then
  echo "$TEXT" | python3 -m piper -m "$MODEL" -f "$OUT"
  echo "saved: $OUT"
else
  TMP="$(mktemp -t jarvis).wav"
  echo "$TEXT" | python3 -m piper -m "$MODEL" -f "$TMP" && afplay "$TMP"
  rm -f "$TMP"
fi
