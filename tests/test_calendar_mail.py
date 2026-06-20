"""Тесты календаря и почты."""
import unittest
from unittest import mock

import jarvis.calendar_mail as cm


class TestCalendarMail(unittest.TestCase):
    @mock.patch.object(cm, "_osa_multi", return_value="")
    def test_today_events_empty(self, mock_osa):
        result = cm.get_today_events()
        self.assertIn("нет событий", result)

    @mock.patch.object(cm, "_osa_multi", return_value="10:00 — Встреча с клиентом\n14:00 — Дедлайн проекта")
    def test_today_events_found(self, mock_osa):
        result = cm.get_today_events()
        self.assertIn("Встреча", result)
        self.assertIn("Дедлайн", result)

    @mock.patch.object(cm, "_osa_multi", return_value="")
    def test_upcoming_empty(self, mock_osa):
        result = cm.get_upcoming_events()
        self.assertIn("Нет", result)

    @mock.patch.object(cm, "_osa", return_value="5")
    def test_unread_mail_count(self, mock_osa):
        result = cm.get_unread_mail_count()
        self.assertIn("5", result)

    @mock.patch.object(cm, "_osa", return_value="0")
    def test_unread_mail_zero(self, mock_osa):
        result = cm.get_unread_mail_count()
        self.assertIn("нет", result.lower())

    @mock.patch.object(cm, "_osa_multi", return_value="● Иван — Re: Проект\n○ Мария — Отчёт")
    def test_recent_mail(self, mock_osa):
        result = cm.get_recent_mail()
        self.assertIn("Иван", result)
        self.assertIn("Мария", result)


if __name__ == "__main__":
    unittest.main()
