"""Тесты новостей и веб-поиска."""
import unittest
from unittest import mock

import jarvis.news as news
import jarvis.webtools as webtools


class TestNews(unittest.TestCase):
    def test_is_news_request(self):
        self.assertTrue(news.is_news_request("какие последние новости"))
        self.assertTrue(news.is_news_request("что нового"))
        self.assertTrue(news.is_news_request("что произошло сегодня"))
        self.assertTrue(news.is_news_request("новости"))
        self.assertFalse(news.is_news_request("открой сафари"))
        self.assertFalse(news.is_news_request("поставь таймер"))

    def test_cache_returns_same(self):
        """Повторный запрос без force возвращает кэш."""
        news._cache = {"time": 9999999999, "text": "тестовый кэш"}
        result = news.get_news()
        self.assertEqual(result, "тестовый кэш")

    def test_empty_cache_no_feed(self):
        """Если фиды недоступны — возвращается сообщение об ошибке."""
        news._cache = {"time": 0, "text": ""}
        with mock.patch.object(news, "_fetch_feed", return_value=[]):
            result = news.get_news(force=True)
            self.assertIn("Не удалось", result)


class TestWebTools(unittest.TestCase):
    def test_needs_web_lookup(self):
        self.assertTrue(webtools.needs_web_lookup("курс доллара"))
        self.assertTrue(webtools.needs_web_lookup("сколько стоит биткоин"))
        self.assertTrue(webtools.needs_web_lookup("результат матча"))
        self.assertFalse(webtools.needs_web_lookup("открой сафари"))
        self.assertFalse(webtools.needs_web_lookup("поставь таймер"))

    @mock.patch.object(webtools, "subprocess")
    def test_smart_search_dollar(self, mock_sub):
        """Курс доллара — должен открыть прямой URL."""
        result = webtools.smart_search("курс доллара сегодня")
        self.assertIn("доллар", result.lower())
        mock_sub.run.assert_called()

    @mock.patch.object(webtools, "subprocess")
    def test_smart_search_general(self, mock_sub):
        """Общий запрос — должен открыть Google."""
        result = webtools.smart_search("какая погода в москве")
        mock_sub.run.assert_called()

    def test_quick_links_exist(self):
        """Прямые ссылки для частых запросов определены."""
        self.assertIn("доллар", webtools._QUICK_LINKS)
        self.assertIn("евро", webtools._QUICK_LINKS)
        self.assertIn("биткоин", webtools._QUICK_LINKS)


if __name__ == "__main__":
    unittest.main()
