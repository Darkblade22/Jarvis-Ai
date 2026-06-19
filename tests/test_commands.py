"""Тесты локальных команд (handle_command) с замоканными вызовами macOS."""
import unittest
from unittest import mock

import jarvis.commands as cmd


class TestHandleCommand(unittest.TestCase):
    # Патчим всё, что лезет в систему / сеть / звук.
    @mock.patch.object(cmd, "requests")
    @mock.patch.object(cmd, "_yandex_play_track")
    @mock.patch.object(cmd, "_media_key")
    @mock.patch.object(cmd, "_osa")
    @mock.patch.object(cmd, "speak")
    @mock.patch.object(cmd, "threading")
    @mock.patch.object(cmd.subprocess, "run")
    @mock.patch.object(cmd.subprocess, "Popen")
    def _run(self, text, popen, srun, threading, speak, osa, media, yandex, requests):
        return cmd.handle_command(text)

    def test_volume_up(self):
        r = self._run("громче")
        self.assertEqual(r, "Делаю громче, сэр.")

    def test_volume_down(self):
        r = self._run("тише")
        self.assertEqual(r, "Делаю тише, сэр.")

    def test_volume_set(self):
        r = self._run("громкость 50")
        self.assertEqual(r, "Громкость 50 процентов.")

    def test_volume_set_clamped(self):
        r = self._run("громкость 999")
        self.assertEqual(r, "Громкость 100 процентов.")

    def test_lock(self):
        r = self._run("заблокируй экран")
        self.assertEqual(r, "Блокирую экран, сэр.")

    def test_sleep(self):
        r = self._run("усни")
        self.assertEqual(r, "Перехожу в спящий режим.")

    def test_time_format(self):
        r = self._run("который час")
        self.assertRegex(r, r"Сейчас \d{2}:\d{2}")

    def test_date(self):
        r = self._run("какое сегодня число")
        self.assertRegex(r, r"Сегодня \d+ [а-я]+")

    def test_timer(self):
        r = self._run("поставь таймер на 5 минут")
        self.assertEqual(r, "Таймер на 5 минут установлен, сэр.")

    def test_timer_no_number(self):
        r = self._run("поставь таймер")
        self.assertEqual(r, "На сколько минут поставить таймер, сэр?")

    def test_cancel_timer(self):
        # добавляем фиктивный таймер, чтобы было что отменять
        cmd._active_timers.append(type("T", (), {"cancel": lambda self: None})())
        r = self._run("отмени таймер")
        self.assertEqual(r, "Таймер отменён, сэр.")

    def test_cancel_timer_no_active(self):
        # Перед тестом очищаем таймеры
        cmd._active_timers.clear()
        r = self._run("стоп таймер")
        self.assertEqual(r, "Нет активных таймеров, сэр.")

    def test_reminder(self):
        r = self._run("напомни через 10 минут позвонить маме")
        self.assertIsNotNone(r)
        self.assertIn("позвонить маме", r)

    def test_reminder_hours(self):
        r = self._run("напомни через 2 часа встреча")
        self.assertIsNotNone(r)
        self.assertIn("встреча", r)
        self.assertIn("часов", r)

    def test_reminder_seconds(self):
        r = self._run("напомни через 30 секунд проверить чайник")
        self.assertIsNotNone(r)
        self.assertIn("секунд", r)

    def test_reminder_no_time(self):
        r = self._run("напомни позвонить")
        self.assertIn("Не понял", r)

    def test_pause(self):
        r = self._run("пауза")
        self.assertEqual(r, "Пауза.")

    def test_next_track(self):
        r = self._run("следующий трек")
        self.assertEqual(r, "Следующий трек.")

    def test_prev_track(self):
        r = self._run("предыдущий трек")
        self.assertEqual(r, "Предыдущий трек.")

    def test_play_music(self):
        r = self._run("включи музыку")
        self.assertEqual(r, "Включаю музыку.")

    def test_screenshot(self):
        r = self._run("сделай скриншот")
        self.assertEqual(r, "Скриншот сохранён на рабочий стол.")

    def test_open_safari(self):
        r = self._run("открой сафари")
        self.assertEqual(r, "Открываю Safari, сэр.")

    def test_open_browser(self):
        r = self._run("открой браузер")
        self.assertEqual(r, "Открываю Safari, сэр.")

    def test_open_telegram(self):
        r = self._run("запусти телеграм")
        self.assertEqual(r, "Открываю Telegram, сэр.")

    def test_web_search(self):
        r = self._run("найди милых котиков")
        self.assertEqual(r, "Ищу: милых котиков")

    def test_web_search_empty(self):
        # «найди» без аргумента: regex требует текст после глагола -> None
        # (поведение оригинала; подсказка недостижима этим путём).
        r = self._run("найди")
        self.assertIsNone(r)

    def test_play_song(self):
        r = self._run("включи песню nothing else matters")
        self.assertEqual(r, "Включаю nothing else matters, сэр.")

    def test_play_song_empty(self):
        # «включи песню» без названия: regex требует текст после «песню» -> None.
        r = self._run("включи песню")
        self.assertIsNone(r)

    def test_home_scene(self):
        r = self._run("папочка дома")
        self.assertEqual(r, "")  # действие уже озвучено внутри

    def test_unknown_returns_none(self):
        r = self._run("расскажи сказку")
        self.assertIsNone(r)

    def test_mute(self):
        r = self._run("выключи звук")
        self.assertEqual(r, "Звук выключен.")

    def test_unmute(self):
        r = self._run("включи звук")
        self.assertEqual(r, "Звук включён.")

    def test_minimize(self):
        r = self._run("сверни окно")
        self.assertEqual(r, "Сворачиваю окно, сэр.")


if __name__ == "__main__":
    unittest.main()
