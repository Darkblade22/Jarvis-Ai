"""Тесты умных напоминаний и личного помощника."""
import unittest

from jarvis.assistant import get_tip, get_proactive_advice, should_offer_tip
from jarvis.wellness import _get_idle_sec


class TestAssistant(unittest.TestCase):
    def test_get_tip_returns_string(self):
        tip = get_tip()
        self.assertIsInstance(tip, str)
        self.assertTrue(len(tip) > 10)

    def test_proactive_advice_productivity(self):
        advice = get_proactive_advice("как повысить продуктивность")
        self.assertIsNotNone(advice)
        self.assertIn("Pomodoro", advice)

    def test_proactive_advice_sport(self):
        advice = get_proactive_advice("посоветуй спорт")
        self.assertIsNotNone(advice)
        self.assertIn("тренировка", advice)

    def test_proactive_advice_learning(self):
        advice = get_proactive_advice("хочу обучение")
        self.assertIsNotNone(advice)

    def test_proactive_advice_none(self):
        advice = get_proactive_advice("открой сафари")
        self.assertIsNone(advice)

    def test_should_offer_tip_throttle(self):
        """should_offer_tip возвращает True не чаще раза в час."""
        # Первый вызов может быть True или False в зависимости от состояния
        result1 = should_offer_tip()
        # Сразу после — должно быть False (throttle)
        result2 = should_offer_tip()
        self.assertFalse(result2)


class TestWellness(unittest.TestCase):
    def test_get_idle_sec_returns_float(self):
        """_get_idle_sec возвращает число (может быть 0 если не удалось)."""
        idle = _get_idle_sec()
        self.assertIsInstance(idle, (int, float))
        self.assertGreaterEqual(idle, 0)


if __name__ == "__main__":
    unittest.main()
