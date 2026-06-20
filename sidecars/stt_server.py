#!/usr/bin/env python3
"""STT sidecar: faster-whisper HTTP сервер.

Загружает модель Whisper один раз, принимает wav через POST /transcribe.
Запускается автоматически из Node.js (server.js) или вручную:
    python3 sidecars/stt_server.py
"""
import http.server
import json
import os
import sys
import tempfile
import io

PORT = int(os.environ.get("STT_SERVER_PORT", "9100"))
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "medium")
WHISPER_LANG = os.environ.get("WHISPER_LANG", "ru")

_models = {}

def get_model(size=WHISPER_MODEL):
    if size not in _models:
        print(f"[stt] Loading Whisper {size}...", flush=True)
        from faster_whisper import WhisperModel
        _models[size] = WhisperModel(
            size, device="cpu", compute_type="int8", cpu_threads=8
        )
        print(f"[stt] Whisper {size} ready.", flush=True)
    return _models[size]


def parse_multipart(body, boundary):
    """Parse multipart/form-data without cgi module."""
    fields = {}
    parts = body.split(b"--" + boundary)
    for part in parts:
        if not part or part == b"--\r\n" or part == b"--\r\n\r\n":
            continue
        part = part.strip(b"\r\n")
        if not part:
            continue
        header_end = part.find(b"\r\n\r\n")
        if header_end < 0:
            continue
        header = part[:header_end].decode("utf-8", errors="replace")
        data = part[header_end + 4:]
        # Extract field name
        name_start = header.find('name="')
        if name_start < 0:
            continue
        name_end = header.find('"', name_start + 6)
        name = header[name_start + 6:name_end]
        # Check if has filename (file field)
        if 'filename="' in header:
            fields[name] = data  # file data
        else:
            fields[name] = data.decode("utf-8", errors="replace").rstrip("\r\n")
    return fields


class STTHandler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/transcribe":
            self.send_error(404)
            return

        content_type = self.headers.get("Content-Type", "")
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)

        if "multipart/form-data" in content_type:
            boundary = content_type.split("boundary=")[1].strip()
            fields = parse_multipart(body, boundary.encode())

            audio_data = fields.get("audio")
            model_size = fields.get("model", WHISPER_MODEL)
            language = fields.get("language", WHISPER_LANG)
            prompt = fields.get("prompt", "")
            beam_size = int(fields.get("beam_size", "1"))
        else:
            self.send_error(400, "Expected multipart/form-data")
            return

        if not audio_data:
            self.send_error(400, "No audio data")
            return

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
            f.write(audio_data)
            wav_path = f.name

        try:
            model = get_model(model_size)
            segments, _ = model.transcribe(
                wav_path,
                language=language,
                temperature=0.0,
                initial_prompt=prompt,
                beam_size=beam_size,
                condition_on_previous_text=False,
            )
            text = "".join(s.text for s in segments).strip()
        except Exception as e:
            text = ""
            print(f"[stt] Error: {e}", file=sys.stderr, flush=True)
        finally:
            os.unlink(wav_path)

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"text": text}).encode("utf-8"))

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok", "model": WHISPER_MODEL}).encode("utf-8"))
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass


class ReusableHTTPServer(http.server.HTTPServer):
    allow_reuse_address = True

if __name__ == "__main__":
    print(f"[stt] STT server starting on port {PORT}...", flush=True)
    server = ReusableHTTPServer(("127.0.0.1", PORT), STTHandler)
    print(f"[stt] Ready at http://localhost:{PORT}", flush=True)
    server.serve_forever()
