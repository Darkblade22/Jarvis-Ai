"""Тесты постоянной памяти диалога (save/load)."""
import json
import os
import tempfile
import unittest
from unittest import mock

import jarvis.llm as llm


class TestMemory(unittest.TestCase):
    def setUp(self):
        self.tmpfile = tempfile.mktemp(suffix=".json")

    def tearDown(self):
        if os.path.exists(self.tmpfile):
            os.remove(self.tmpfile)

    def test_save_load_roundtrip(self):
        with mock.patch.object(llm, "MEMORY_FILE", self.tmpfile):
            llm._history.clear()
            llm._history.append({"role": "user", "content": "привет"})
            llm._history.append({"role": "assistant", "content": "здравствуйте, сэр"})
            llm._persist()

            # очистили и загружаем
            llm._history.clear()
            self.assertEqual(len(llm._history), 0)
            llm.load_history()
            self.assertEqual(len(llm._history), 2)
            self.assertEqual(llm._history[0]["content"], "привет")

    def test_reset_clears_and_persists(self):
        with mock.patch.object(llm, "MEMORY_FILE", self.tmpfile):
            llm._history.clear()
            llm._history.append({"role": "user", "content": "тест"})
            llm.reset_history()
            self.assertEqual(len(llm._history), 0)
            # файл на диске должен быть пустым списком
            with open(self.tmpfile) as f:
                self.assertEqual(json.load(f), [])

    def test_load_nonexistent_is_noop(self):
        with mock.patch.object(llm, "MEMORY_FILE", "/nonexistent/file.json"):
            llm._history.clear()
            llm.load_history()
            self.assertEqual(len(llm._history), 0)

    def test_load_trims_to_max(self):
        with mock.patch.object(llm, "MEMORY_FILE", self.tmpfile):
            # пишем 50 реплик
            data = [{"role": "user", "content": f"msg{i}"} for i in range(50)]
            with open(self.tmpfile, "w") as f:
                json.dump(data, f)
            llm._history.clear()
            llm.load_history()
            self.assertLessEqual(len(llm._history), llm.MAX_HISTORY)


if __name__ == "__main__":
    unittest.main()
