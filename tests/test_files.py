"""Тесты файловых операций (list_dir, read_file, write_file)."""
import os
import tempfile
import unittest

from jarvis.commands import list_dir, read_file, write_file


class TestFileOps(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.mkdtemp()
        self.tmpfile = os.path.join(self.tmpdir, "test.txt")

    def test_write_and_read(self):
        r = write_file(self.tmpfile, "привет, сэр")
        self.assertIn("Сохранено", r)
        r = read_file(self.tmpfile)
        self.assertEqual(r, "привет, сэр")

    def test_read_nonexistent(self):
        r = read_file("/nonexistent/path/file.txt")
        self.assertIn("не найден", r)

    def test_list_dir(self):
        write_file(os.path.join(self.tmpdir, "a.txt"), "x")
        write_file(os.path.join(self.tmpdir, "b.txt"), "y")
        r = list_dir(self.tmpdir)
        self.assertIn("a.txt", r)
        self.assertIn("b.txt", r)

    def test_list_dir_nonexistent(self):
        r = list_dir("/nonexistent/dir")
        self.assertIn("не найден", r)

    def test_list_dir_empty(self):
        r = list_dir(self.tmpdir)
        self.assertIn("пуст", r)

    def test_read_file_truncation(self):
        write_file(self.tmpfile, "x" * 1000)
        r = read_file(self.tmpfile, max_chars=100)
        self.assertIn("…", r)
        self.assertLess(len(r), 200)  # усечено, а не целиком 1000 символов


if __name__ == "__main__":
    unittest.main()
