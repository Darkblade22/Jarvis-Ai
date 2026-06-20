"""Тесты долговременной памяти."""
import os
import tempfile
import unittest
from unittest import mock

import jarvis.memory_store as ms


class TestMemoryStore(unittest.TestCase):
    def setUp(self):
        self.tmpfile = tempfile.mktemp(suffix=".json")
        self._patch = mock.patch.object(ms, "MEMORY_STORE_FILE", self.tmpfile)
        self._patch.start()
        ms._store = None  # сбрасываем кэш

    def tearDown(self):
        self._patch.stop()
        if os.path.exists(self.tmpfile):
            os.remove(self.tmpfile)
        ms._store = None

    def test_add_and_list_project(self):
        ms.add_project("StopVape", "Проект по отказу от вейпов")
        result = ms.list_projects()
        self.assertIn("StopVape", result)

    def test_add_duplicate_project_updates(self):
        ms.add_project("Alpha", "версия 1")
        ms.add_project("Alpha", "версия 2")
        projects = ms.get_projects()
        self.assertEqual(len(projects), 1)
        self.assertEqual(projects[0]["description"], "версия 2")

    def test_remove_project(self):
        ms.add_project("Beta")
        result = ms.remove_project("Beta")
        self.assertIn("удалён", result)
        self.assertEqual(len(ms.get_projects()), 0)

    def test_add_and_list_task(self):
        ms.add_task("Написать тесты", "high")
        result = ms.list_tasks()
        self.assertIn("Написать тесты", result)

    def test_complete_task(self):
        ms.add_task("Купить хлеб")
        result = ms.complete_task("хлеб")
        self.assertIn("выполненной", result)
        open_tasks = ms.get_tasks("open")
        self.assertEqual(len(open_tasks), 0)

    def test_add_and_list_goal(self):
        ms.add_goal("Выучить Python")
        result = ms.list_goals()
        self.assertIn("Выучить Python", result)

    def test_add_fact(self):
        ms.add_fact("Пользователь живёт в Екатеринбурге")
        facts = ms.get_facts()
        self.assertIn("Пользователь живёт в Екатеринбурге", facts)

    def test_remove_fact(self):
        ms.add_fact("Старый факт")
        result = ms.remove_fact("Старый")
        self.assertIn("Удалено", result)

    def test_set_and_get_pref(self):
        ms.set_pref("язык", "Python")
        self.assertEqual(ms.get_pref("язык"), "Python")

    def test_context_str(self):
        ms.add_project("ProjectX")
        ms.add_task("Задача 1")
        ctx = ms.get_context_str()
        self.assertIn("ProjectX", ctx)
        self.assertIn("Задача 1", ctx)

    def test_empty_context_str(self):
        ctx = ms.get_context_str()
        self.assertEqual(ctx, "")


if __name__ == "__main__":
    unittest.main()
