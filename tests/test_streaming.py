"""Тесты стриминга ответа по предложениям."""
import unittest
from unittest import mock

import jarvis.main as main


class TestStreaming(unittest.TestCase):
    @mock.patch.object(main, "speak")
    def test_sentences_spoken_separately(self, mock_speak):
        """Текст из нескольких предложений озвучивается по отдельности."""
        chunks = ["Привет, сэр. ", "Как я могу", " помочь? ", "Всегда готов."]
        main._speak_streaming(iter(chunks))
        # speak должен быть вызван 3 раза: "Привет, сэр.", "Как я могу помочь?", "Всегда готов."
        calls = [c.args[0] for c in mock_speak.call_args_list]
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[0], "Привет, сэр.")
        self.assertEqual(calls[1], "Как я могу помочь?")
        self.assertEqual(calls[2], "Всегда готов.")

    @mock.patch.object(main, "speak")
    def test_no_trailing_punctuation(self, mock_speak):
        """Остаток без точки в конце тоже озвучивается."""
        main._speak_streaming(iter(["Одно предложение", " без точки"]))
        calls = [c.args[0] for c in mock_speak.call_args_list]
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0], "Одно предложение без точки")

    @mock.patch.object(main, "speak")
    def test_empty_input(self, mock_speak):
        """Пустой стрим — speak не вызывается."""
        main._speak_streaming(iter([]))
        mock_speak.assert_not_called()


if __name__ == "__main__":
    unittest.main()
