"""Тесты распознавания слова-активации «Джарвис» и очистки фразы."""
import unittest

from jarvis.stt import has_wake, strip_wake_word


class TestHasWake(unittest.TestCase):
    def test_exact(self):
        self.assertTrue(has_wake("Джарвис, открой Сафари"))
        self.assertTrue(has_wake("джарвис включи музыку"))

    def test_misspellings(self):
        for w in ("джарвес", "жарвис", "чарвис", "джервис", "jarvis"):
            self.assertTrue(has_wake(f"{w}, сколько времени"), f"missed {w!r}")

    def test_fuzzy_regex(self):
        # варианты, которые ловит regex, но не точный список
        self.assertTrue(has_wake("дарвис помоги"))

    def test_plain_words_not_triggered(self):
        # обычные слова не должны срабатывать
        for t in ("открой браузер", "включи музыку", "поставь таймер",
                  "какая погода", "сделай скриншот"):
            self.assertFalse(has_wake(t), f"ложное срабатывание на {t!r}")

    def test_song_lyrics_not_triggered(self):
        # текст песни не должен будить
        self.assertFalse(has_wake("поют птицы и черви ползут"))


class TestStripWakeWord(unittest.TestCase):
    def test_removes_name(self):
        self.assertEqual(strip_wake_word("Джарвис, открой Сафари"), "открой сафари")

    def test_removes_misspelled(self):
        self.assertEqual(strip_wake_word("джарвес включи музыку"), "включи музыку")

    def test_only_name(self):
        # только имя -> пустая команда
        self.assertEqual(strip_wake_word("Джарвис"), "")

    def test_strips_junk_leads(self):
        # мусорные коротыши в начале убираются
        self.assertEqual(strip_wake_word("и открой сафари"), "открой сафари")

    def test_preserves_command_without_name(self):
        self.assertEqual(strip_wake_word("открой сафари"), "открой сафари")


if __name__ == "__main__":
    unittest.main()
