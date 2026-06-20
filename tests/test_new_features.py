"""Тесты новых команд: календарь (создание), уведомления, macos_utils."""
import unittest
from unittest import mock

import jarvis.commands as cmd
import jarvis.macos_utils as mu
import jarvis.calendar_mail as cm


class TestMacOSUtils(unittest.TestCase):
    @mock.patch("jarvis.macos_utils.subprocess")
    def test_osa_calls_osascript(self, mock_sub):
        mock_sub.run.return_value = mock.Mock(stdout="OK\n")
        result = mu.osa('tell app "Finder" to get name')
        self.assertEqual(result, "OK")

    @mock.patch.object(mu, "osa")
    def test_notify_calls_osa(self, mock_osa):
        mu.notify("Title", "Message")
        mock_osa.assert_called_once()
        call_arg = mock_osa.call_args[0][0]
        self.assertIn("Title", call_arg)
        self.assertIn("Message", call_arg)


class TestCalendarCreate(unittest.TestCase):
    def test_parse_relative_date_today(self):
        from unittest import mock as _m
        from jarvis.geo import now as geo_now
        with _m.patch.object(cm, "_osa", return_value=""):
            date_str, time_str = cm.parse_relative_date("сегодня в 15:30")
            self.assertIsNotNone(date_str)
            self.assertEqual(time_str, "15:30")

    def test_parse_relative_date_tomorrow(self):
        date_str, time_str = cm.parse_relative_date("завтра в 14")
        self.assertIsNotNone(date_str)
        self.assertEqual(time_str, "14:00")

    def test_parse_relative_date_none(self):
        date_str, time_str = cm.parse_relative_date("что-то без даты")
        self.assertIsNone(date_str)

    @mock.patch.object(cm, "_osa", return_value="iCloud")
    @mock.patch.object(cm, "_osa_multi", return_value="")
    def test_create_event_success(self, mock_multi, mock_osa):
        result = cm.create_event("Встреча", "20.06.2026", "15:00")
        self.assertIn("добавлено", result)
        self.assertIn("Встреча", result)

    def test_create_event_bad_date(self):
        result = cm.create_event("Встреча", "bad", "bad")
        self.assertIn("Не понял", result)


class TestNewCommands(unittest.TestCase):
    @mock.patch.object(cmd, "requests")
    @mock.patch.object(cmd, "_yandex_play_track")
    @mock.patch.object(cmd, "_media_key")
    @mock.patch.object(cmd, "_osa")
    @mock.patch.object(cmd, "speak")
    @mock.patch.object(cmd, "threading")
    @mock.patch.object(cmd.subprocess, "run")
    @mock.patch.object(cmd.subprocess, "Popen")
    @mock.patch.object(cmd, "calendar_mail")
    def _run(self, text, mock_cal, popen, srun, threading, speak, osa, media, yandex, requests):
        return cmd.handle_command(text)

    def test_create_event_command(self):
        mock_cal = self._run.__wrapped__ if hasattr(self._run, '__wrapped__') else None
        # Тестируем напрямую через моки
        with mock.patch.object(cmd, "speak"), \
             mock.patch.object(cmd, "calendar_mail") as mock_cm, \
             mock.patch.object(cmd.subprocess, "run"), \
             mock.patch.object(cmd.subprocess, "Popen"), \
             mock.patch.object(cmd, "requests"), \
             mock.patch.object(cmd, "threading"), \
             mock.patch.object(cmd, "_osa"), \
             mock.patch.object(cmd, "_media_key"), \
             mock.patch.object(cmd, "_yandex_play_track"):
            mock_cm.parse_relative_date.return_value = ("21.06.2026", "15:00")
            mock_cm.create_event.return_value = "Событие добавлено, сэр."
            result = cmd.handle_command("добавь встречу с клиентом завтра в 15:00")
            self.assertEqual(result, "Событие добавлено, сэр.")

    def test_close_window_command(self):
        with mock.patch.object(cmd, "speak"), \
             mock.patch.object(cmd, "_osa") as mock_osa, \
             mock.patch.object(cmd.subprocess, "run"), \
             mock.patch.object(cmd.subprocess, "Popen"), \
             mock.patch.object(cmd, "requests"), \
             mock.patch.object(cmd, "threading"), \
             mock.patch.object(cmd, "_media_key"), \
             mock.patch.object(cmd, "_yandex_play_track"):
            result = cmd.handle_command("закрой окно")
            self.assertEqual(result, "Закрываю окно, сэр.")

    def test_create_folder_command(self):
        with mock.patch.object(cmd, "speak"), \
             mock.patch.object(cmd, "_osa"), \
             mock.patch.object(cmd.subprocess, "run"), \
             mock.patch.object(cmd.subprocess, "Popen"), \
             mock.patch.object(cmd, "requests"), \
             mock.patch.object(cmd, "threading"), \
             mock.patch.object(cmd, "_media_key"), \
             mock.patch.object(cmd, "_yandex_play_track"), \
             mock.patch("os.makedirs"):
            result = cmd.handle_command("создай папку Тест на рабочем столе")
            self.assertIn("тест", result.lower())
            self.assertIn("создана", result)

    def test_remember_command(self):
        with mock.patch.object(cmd, "speak"), \
             mock.patch.object(cmd, "_osa"), \
             mock.patch.object(cmd.subprocess, "run"), \
             mock.patch.object(cmd.subprocess, "Popen"), \
             mock.patch.object(cmd, "requests"), \
             mock.patch.object(cmd, "threading"), \
             mock.patch.object(cmd, "_media_key"), \
             mock.patch.object(cmd, "_yandex_play_track"), \
             mock.patch.object(cmd.memory_store, "add_fact", return_value="Запомнил, сэр."):
            result = cmd.handle_command("запомни что я люблю Python")
            self.assertEqual(result, "Запомнил, сэр.")

    def test_forget_command(self):
        with mock.patch.object(cmd, "speak"), \
             mock.patch.object(cmd, "_osa"), \
             mock.patch.object(cmd.subprocess, "run"), \
             mock.patch.object(cmd.subprocess, "Popen"), \
             mock.patch.object(cmd, "requests"), \
             mock.patch.object(cmd, "threading"), \
             mock.patch.object(cmd, "_media_key"), \
             mock.patch.object(cmd, "_yandex_play_track"), \
             mock.patch.object(cmd.memory_store, "remove_fact", return_value="Удалено, сэр."):
            result = cmd.handle_command("забудь старый проект")
            self.assertEqual(result, "Удалено, сэр.")


if __name__ == "__main__":
    unittest.main()
