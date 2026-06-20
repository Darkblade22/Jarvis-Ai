"""Тесты геолокации и часового пояса."""
import unittest
from datetime import datetime, timezone, timedelta

from jarvis.geo import get_timezone, now, now_str, detect_city, get_city, is_evening, is_night, is_morning


class TestGeo(unittest.TestCase):
    def test_timezone_is_yekaterinburg(self):
        """Часовой пояс должен быть UTC+5 (Екатеринбург)."""
        tz = get_timezone()
        # Проверяем смещение: UTC+5 = 5*3600 секунд
        sample = datetime(2026, 6, 20, 12, 0, tzinfo=tz)
        utc_offset = sample.utcoffset()
        self.assertEqual(utc_offset, timedelta(hours=5))

    def test_now_returns_aware_datetime(self):
        """now() должен возвращать datetime с timezone info."""
        t = now()
        self.assertIsNotNone(t.tzinfo)

    def test_now_str_format(self):
        """now_str должен возвращать время в формате HH:MM."""
        s = now_str()
        self.assertRegex(s, r"\d{2}:\d{2}")

    def test_get_city_returns_default(self):
        """get_city должен возвращать хотя бы DEFAULT_CITY."""
        city = get_city()
        self.assertIsInstance(city, str)
        self.assertTrue(len(city) > 0)

    def test_time_period_functions(self):
        """Функции is_morning/is_evening/is_night возвращают bool."""
        self.assertIsInstance(is_morning(), bool)
        self.assertIsInstance(is_evening(), bool)
        self.assertIsInstance(is_night(), bool)


if __name__ == "__main__":
    unittest.main()
