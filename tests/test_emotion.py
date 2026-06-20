"""Тесты эмоционального интеллекта."""
import os
import tempfile
import unittest

import numpy as np
import scipy.io.wavfile as wav

import jarvis.emotion as emotion


class TestEmotion(unittest.TestCase):
    def _make_wav(self, fs=16000, duration=1.0, freq=200, noise_level=1000):
        """Создать тестовый wav-файл."""
        t = np.linspace(0, duration, int(fs * duration))
        signal = noise_level * np.sin(2 * np.pi * freq * t).astype(np.float32)
        path = tempfile.mktemp(suffix=".wav")
        wav.write(path, fs, signal.astype(np.int16))
        return path

    def test_analyze_returns_dict(self):
        path = self._make_wav()
        try:
            result = emotion.analyze_audio(path)
            self.assertIn("emotion", result)
            self.assertIn("energy", result)
            self.assertIn("tempo", result)
        finally:
            os.remove(path)

    def test_low_energy_is_fatigue(self):
        path = self._make_wav(noise_level=50)
        try:
            result = emotion.analyze_audio(path)
            self.assertIn(result["emotion"], ("усталость", "нейтральное"))
        finally:
            os.remove(path)

    def test_high_energy_is_active(self):
        path = self._make_wav(noise_level=4000, freq=500)
        try:
            result = emotion.analyze_audio(path)
            self.assertIn(result["emotion"], ("раздражение", "хорошее настроение", "нейтральное"))
        finally:
            os.remove(path)

    def test_get_emotion_context(self):
        emotion._LAST_EMOTION = "усталость"
        ctx = emotion.get_emotion_context()
        self.assertIn("уставш", ctx.lower())

    def test_neutral_context_empty(self):
        emotion._LAST_EMOTION = "нейтральное"
        ctx = emotion.get_emotion_context()
        self.assertEqual(ctx, "")


if __name__ == "__main__":
    unittest.main()
