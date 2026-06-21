#!/usr/bin/env python3
"""TTS sidecar: Piper + XTTS HTTP сервер.

Синтезирует речь через Piper (быстро) или XTTS (качественно, клон голоса).
Запускается автоматически из Node.js или вручную:
    python3 sidecars/tts_server.py
"""
import http.server
import json
import os
import sys
import tempfile

PORT = int(os.environ.get("TTS_SERVER_PORT", "9101"))
PIPER_MODEL = os.environ.get("PIPER_MODEL", "ru_RU-dmitri-medium.onnx")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XTTS_REFS = [
    os.path.join(ROOT, "jarvis-voice-pack_18e46ae9e3_VSTHEMES-ORG",
                 "Jarvis Sound Pack от Jarvis Desktop", f)
    for f in (
        "Судя по всему, использование костюма железного человека усугубляет ваше состояние.wav",
        "Предлагаемый элемент может стать безвредной заменой палладию.wav",
        "Сэр, для реальной попытки полета не просчитаны еще террабайты данных.wav",
        "К сожалению его невозможно синтезировать.wav",
    )
]

import threading

# ВАЖНО: правильное имя переменной — COQUI_TOS_AGREED (раньше была опечатка
# COUI_TOS_AGREED без Q, из-за чего XTTS не проходил TOS-согласие и молча
# откатывался на роботизированный Piper).
os.environ.setdefault("COQUI_TOS_AGREED", "1")

_xtts = None
_xtts_lock = threading.Lock()


def get_xtts():
    global _xtts
    if _xtts is not None:
        return _xtts
    with _xtts_lock:
        if _xtts is None:
            try:
                from TTS.api import TTS
                print("[tts] Loading XTTS (клон голоса JARVIS)...", flush=True)
                _xtts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to("cpu")
                print("[tts] XTTS ready.", flush=True)
            except Exception as e:
                print(f"[tts] XTTS unavailable: {e}", file=sys.stderr, flush=True)
    return _xtts


def piper_synthesize(text, wav_path):
    import subprocess
    subprocess.run(
        ["python3", "-m", "piper", "-m", PIPER_MODEL, "-f", wav_path],
        input=text.encode("utf-8"), check=True,
    )


def xtts_synthesize(text, wav_path):
    xtts = get_xtts()
    if xtts is None:
        raise RuntimeError("XTTS not loaded")
    xtts.tts_to_file(
        text=text, speaker_wav=XTTS_REFS, language="ru",
        file_path=wav_path,
        temperature=0.75, length_penalty=1.0, speed=1.05,
    )


class TTSHandler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/synthesize":
            self.send_error(404)
            return

        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        data = json.loads(body)

        text = data.get("text", "")
        engine = data.get("engine", "piper")

        if not text.strip():
            self.send_error(400, "text required")
            return

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
            wav_path = f.name

        try:
            if engine == "xtts":
                try:
                    xtts_synthesize(text, wav_path)
                except Exception:
                    piper_synthesize(text, wav_path)
            else:
                piper_synthesize(text, wav_path)

            with open(wav_path, "rb") as wf:
                audio_data = wf.read()

            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio_data)))
            self.end_headers()
            self.wfile.write(audio_data)
        except Exception as e:
            self.send_error(500, str(e))
        finally:
            os.unlink(wav_path)

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({
                "status": "ok",
                "xtts": _xtts is not None,
                "piper": os.path.exists(PIPER_MODEL),
            }).encode("utf-8"))
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass


from socketserver import ThreadingMixIn


class ReusableHTTPServer(ThreadingMixIn, http.server.HTTPServer):
    # Многопоточный сервер: синтез XTTS долгий и не должен блокировать
    # /health и параллельную пред-генерацию следующих фраз.
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    piper_path = os.path.join(ROOT, PIPER_MODEL)
    if not os.path.exists(piper_path):
        print(f"[tts] Warning: Piper model not found at {piper_path}", file=sys.stderr, flush=True)

    # Прогреваем XTTS в фоне: сервер отвечает сразу, голос JARVIS готов через ~10-30с.
    threading.Thread(target=get_xtts, daemon=True).start()

    print(f"[tts] TTS server starting on port {PORT}...", flush=True)
    server = ReusableHTTPServer(("127.0.0.1", PORT), TTSHandler)
    print(f"[tts] Ready at http://localhost:{PORT}", flush=True)
    server.serve_forever()
