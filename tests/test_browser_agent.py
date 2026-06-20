"""Тесты браузерного агента."""
import unittest
from unittest import mock

import jarvis.browser_agent as ba


class TestBrowserAgent(unittest.TestCase):
    @mock.patch.object(ba, "_osa")
    def test_get_active_browser_safari(self, mock_osa):
        mock_osa.return_value = "Safari"
        self.assertEqual(ba.get_active_browser(), "Safari")

    @mock.patch.object(ba, "_osa")
    def test_get_active_browser_none(self, mock_osa):
        mock_osa.return_value = "Finder"
        self.assertIsNone(ba.get_active_browser())

    @mock.patch.object(ba, "subprocess")
    def test_open_url(self, mock_sub):
        ba.open_url("https://example.com")
        mock_sub.run.assert_called()

    @mock.patch.object(ba, "subprocess")
    def test_search_google(self, mock_sub):
        result = ba.search_google("test query")
        self.assertIn("Ищу", result)

    @mock.patch.object(ba, "execute_js", return_value="Title 1 ::: http://a\nTitle 2 ::: http://b")
    @mock.patch.object(ba, "search_google")
    def test_collect_data(self, mock_search, mock_js):
        result = ba.collect_data("test", max_items=5)
        self.assertIn("нашёл", result.lower())
        self.assertIn("Title", result)


if __name__ == "__main__":
    unittest.main()
