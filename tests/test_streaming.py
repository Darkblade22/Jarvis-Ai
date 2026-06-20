"""Тесты стриминга ответа по предложениям."""
import unittest
from unittest import mock

import jarvis.main as main


class TestStreaming(unittest.TestCase):
    @mock.patch.object(main, "speak_streaming_parallel")
    def test_sentences_spoken_separately(self, mock_parallel):
        """Текст из нескольких предложений передаётся в parallel TTS."""
        chunks = ["Привет, сэр. ", "Как я могу", " помочь? ", "Всегда готов."]
        main._speak_streaming(iter(chunks))
        # speak_streaming_parallel получает список предложений
        call_args = mock_parallel.call_args
        sentences = call_args[0][0]
        self.assertEqual(len(sentences), 3)
        self.assertEqual(sentences[0], "Привет, сэр.")
        self.assertEqual(sentences[1], "Как я могу помочь?")
        self.assertEqual(sentences[2], "Всегда готов.")

    @mock.patch.object(main, "speak_streaming_parallel")
    def test_no_trailing_punctuation(self, mock_parallel):
        """Остаток без точки в конце тоже озвучивается."""
        main._speak_streaming(iter(["Одно предложение", " без точки"]))
        call_args = mock_parallel.call_args
        sentences = call_args[0][0]
        self.assertEqual(len(sentences), 1)
        self.assertEqual(sentences[0], "Одно предложение без точки")

    @mock.patch.object(main, "speak_streaming_parallel")
    def test_empty_input(self, mock_parallel):
        """Пустой стрим — parallel не вызывается."""
        main._speak_streaming(iter([]))
        mock_parallel.assert_not_called()


if __name__ == "__main__":
    unittest.main()
