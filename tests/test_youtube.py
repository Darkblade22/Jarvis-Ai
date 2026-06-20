"""Тесты YouTube модуля."""
import unittest

import jarvis.youtube as yt


class TestYouTube(unittest.TestCase):
    def test_extract_video_id_standard(self):
        self.assertEqual(yt.extract_video_id("https://youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ")

    def test_extract_video_id_short(self):
        self.assertEqual(yt.extract_video_id("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ")

    def test_extract_video_id_embed(self):
        self.assertEqual(yt.extract_video_id("https://youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ")

    def test_extract_video_id_shorts(self):
        self.assertEqual(yt.extract_video_id("https://youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ")

    def test_extract_video_id_invalid(self):
        self.assertEqual(yt.extract_video_id("https://google.com"), "")

    def test_is_youtube_url(self):
        self.assertTrue(yt.is_youtube_url("https://youtube.com/watch?v=abc"))
        self.assertTrue(yt.is_youtube_url("https://youtu.be/abc"))
        self.assertFalse(yt.is_youtube_url("https://google.com"))

    def test_parse_subtitles_vtt(self):
        """Парсинг VTT формата."""
        import tempfile
        import os
        vtt = """WEBVTT
Kind: captions
Language: ru

00:00:01.000 --> 00:00:04.000
Привет всем

00:00:04.500 --> 00:00:07.000
Сегодня поговорим о технологиях
"""
        path = tempfile.mktemp(suffix=".vtt")
        with open(path, "w") as f:
            f.write(vtt)
        try:
            result = yt._parse_subtitles(path)
            self.assertIn("Привет", result)
            self.assertIn("технологиях", result)
        finally:
            os.remove(path)


if __name__ == "__main__":
    unittest.main()
