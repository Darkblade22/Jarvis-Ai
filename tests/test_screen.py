"""Тесты контекста экрана."""
import unittest
from unittest import mock

import jarvis.screen as screen


class TestScreen(unittest.TestCase):
    def test_categorize_code(self):
        self.assertEqual(screen._categorize("Visual Studio Code"), "код")
        self.assertEqual(screen._categorize("Trae"), "код")
        self.assertEqual(screen._categorize("Terminal"), "код")

    def test_categorize_browser(self):
        self.assertEqual(screen._categorize("Safari"), "браузер")
        self.assertEqual(screen._categorize("Google Chrome"), "браузер")

    def test_categorize_communication(self):
        self.assertEqual(screen._categorize("Telegram"), "общение")

    def test_categorize_unknown(self):
        self.assertEqual(screen._categorize("UnknownApp"), "")

    def test_get_context_returns_dict(self):
        ctx = screen.get_context()
        self.assertIsInstance(ctx, dict)
        self.assertIn("app", ctx)
        self.assertIn("category", ctx)
        self.assertIn("title", ctx)
        self.assertIn("url", ctx)

    @mock.patch.object(screen, "_get_active_app", return_value="Visual Studio Code")
    @mock.patch.object(screen, "_get_active_window_title", return_value="main.py")
    @mock.patch.object(screen, "_get_browser_url", return_value="")
    def test_update_sets_context(self, mock_url, mock_title, mock_app):
        screen._update()
        ctx = screen.get_context()
        self.assertEqual(ctx["app"], "Visual Studio Code")
        self.assertEqual(ctx["category"], "код")
        self.assertEqual(ctx["title"], "main.py")

    def test_is_working_on_code(self):
        with mock.patch.object(screen, "get_context",
                               return_value={"app": "Trae", "category": "код", "title": "", "url": ""}):
            self.assertTrue(screen.is_working_on_code())
            self.assertFalse(screen.is_in_browser())


if __name__ == "__main__":
    unittest.main()
