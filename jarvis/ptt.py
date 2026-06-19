"""Push-to-talk: глобальная горячая клавиша для активации записи.

Использует Quartz CGEventTap для перехвата клавиш. Требует разрешение
«Accessibility» в System Settings -> Privacy & Security.

Настройка в jarvis/config.py: PTT_KEY (keycode), PTT_MODIFIERS.
По умолчанию выключено (PTT_KEY = None).
"""
import logging
import threading

from .config import PTT_KEY, PTT_MODIFIERS

log = logging.getLogger("jarvis.ptt")

# Флаг: клавиша нажата -> главный цикл слушает фразу без wake-word.
ptt_active = False
_tap = None


def is_enabled():
    """Включён ли push-to-talk."""
    return PTT_KEY is not None


def _callback(proxy, event_type, event, refcon):
    """Перехватчик событий клавиатуры."""
    global ptt_active
    import Quartz
    if event_type != Quartz.kCGEventKeyDown:
        return event
    keycode = Quartz.CGEventGetIntegerValueField(event, Quartz.kCGKeyboardEventKeycode)
    flags = Quartz.CGEventGetFlags(event)
    if keycode == PTT_KEY and (flags & PTT_MODIFIERS):
        ptt_active = True
        log.debug("PTT нажата")
    return event


def start():
    """Запустить перехват клавиш в фоновом потоке. No-op если PTT выключен."""
    global _tap
    if not is_enabled():
        return
    try:
        import Quartz
        from AppKit import NSSystemDefined, NSEvent
    except Exception as e:
        log.warning("Quartz недоступен для PTT: %s", e)
        return

    def _run():
        global _tap
        try:
            _tap = Quartz.CGEventTapCreate(
                Quartz.kCGSessionEventTap,
                Quartz.kCGHeadInsertEventTap,
                Quartz.kCGEventTapOptionListenOnly,
                Quartz.CGEventMaskBit(Quartz.kCGEventKeyDown),
                _callback,
                None,
            )
            if not _tap:
                log.warning("PTT: не удалось создать event tap. "
                            "Проверьте разрешение Accessibility.")
                return
            src = Quartz.CFMachPortCreateRunLoopSource(None, _tap, 0)
            Quartz.CFRunLoopAddSource(
                Quartz.CFRunLoopGetCurrent(), src,
                Quartz.kCFRunLoopDefaultMode,
            )
            Quartz.CGEventTapEnable(_tap, True)
            Quartz.CFRunLoopRun()
        except Exception as e:
            log.warning("PTT поток упал: %s", e)

    t = threading.Thread(target=_run, daemon=True)
    t.start()
    log.info("PTT активен (keycode=%s)", PTT_KEY)


def consume():
    """Если PTT нажат — вернуть True и сбросить флаг (одноразово)."""
    global ptt_active
    if ptt_active:
        ptt_active = False
        return True
    return False
