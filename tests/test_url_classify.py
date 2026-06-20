"""Тесты URL-классификации экрана."""
import unittest
from unittest import mock

import jarvis.screen as screen


class TestURLClassification(unittest.TestCase):
    def test_social_media(self):
        self.assertEqual(screen.classify_url("https://vk.com/feed"), "социальные сети")
        self.assertEqual(screen.classify_url("https://instagram.com/explore"), "социальные сети")
        self.assertEqual(screen.classify_url("https://twitter.com/home"), "социальные сети")

    def test_work_tools(self):
        self.assertEqual(screen.classify_url("https://github.com/repo"), "рабочий инструмент")
        self.assertEqual(screen.classify_url("https://figma.com/file"), "рабочий инструмент")
        self.assertEqual(screen.classify_url("https://notion.so/page"), "рабочий инструмент")

    def test_video(self):
        self.assertEqual(screen.classify_url("https://youtube.com/watch?v=abc"), "видео")
        self.assertEqual(screen.classify_url("https://youtu.be/abc"), "видео")

    def test_news(self):
        self.assertEqual(screen.classify_url("https://habr.com/ru/articles"), "новости")
        self.assertEqual(screen.classify_url("https://vc.ru/something"), "новости")

    def test_other(self):
        self.assertEqual(screen.classify_url("https://example.com"), "другое")

    @mock.patch.object(screen, "get_context")
    def test_is_social_media_true(self, mock_ctx):
        mock_ctx.return_value = {"url": "https://vk.com", "app": "", "category": "", "title": ""}
        self.assertTrue(screen.is_social_media())

    @mock.patch.object(screen, "get_context")
    def test_is_social_media_false(self, mock_ctx):
        mock_ctx.return_value = {"url": "https://github.com", "app": "", "category": "", "title": ""}
        self.assertFalse(screen.is_social_media())


if __name__ == "__main__":
    unittest.main()
