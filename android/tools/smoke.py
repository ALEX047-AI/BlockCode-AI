#!/usr/bin/env python3
"""Смоук APK на эмуляторе или телефоне (adb): установка, экран подключения, ввод адреса сервера BlockCode,
переход в IDE сервера. Сервер должен работать заранее; эмулятор видит компьютер по адресу 10.0.2.2.

    python3 android/tools/smoke.py --apk app-release.apk --server http://10.0.2.2:8765 --shots out/

Проверяется по экрану (uiautomator видит содержимое WebView): сначала экран подключения, затем страница
сервера. Снимки экрана сохраняются в --shots. Код возврата 0 — все шаги прошли.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PKG = "lab.sukharev.blockcode"


def adb(*args: str, check: bool = True, timeout: int = 120) -> str:
    res = subprocess.run(["adb", *args], capture_output=True, text=True, timeout=timeout)
    if check and res.returncode != 0:
        raise RuntimeError(f"adb {' '.join(args)}: {res.stderr.strip() or res.stdout.strip()}")
    return res.stdout


def wait_boot(limit: float) -> None:
    end = time.time() + limit
    adb("wait-for-device", timeout=int(limit))
    while time.time() < end:
        booted = adb("shell", "getprop", "sys.boot_completed", check=False).strip() == "1"
        # После загрузки служба пакетов отвечает не сразу (особенно без аппаратного ускорения)
        if booted and "package:" in adb("shell", "pm", "path", "android", check=False):
            return
        time.sleep(3)
    raise RuntimeError("эмулятор не загрузился")


def dump() -> ET.Element | None:
    adb("shell", "uiautomator", "dump", "/data/local/tmp/ui.xml", check=False, timeout=90)
    raw = adb("shell", "cat", "/data/local/tmp/ui.xml", check=False)
    start = raw.find("<?xml")
    if start < 0:
        return None
    try:
        return ET.fromstring(raw[start:])
    except ET.ParseError:
        return None


def texts(root: ET.Element | None) -> list[str]:
    if root is None:
        return []
    out = []
    for n in root.iter("node"):
        for key in ("text", "content-desc"):
            v = n.get(key) or ""
            if v.strip():
                out.append(v.strip())
    return out


def wait_text(patterns: list[str], limit: float, absent: list[str] | None = None) -> tuple[ET.Element | None, str]:
    end = time.time() + limit
    last: list[str] = []
    while time.time() < end:
        root = dump()
        last = texts(root)
        if absent and any(re.search(x, t, re.I) for t in last for x in absent):
            time.sleep(4)
            continue
        for t in last:
            for p in patterns:
                if re.search(p, t, re.I):
                    return root, t
        time.sleep(4)
    raise RuntimeError(f"на экране нет {patterns}; видно: {last[:25]}")


def center(node: ET.Element) -> tuple[int, int]:
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds", "[0,0][0,0]")))
    return (x1 + x2) // 2, (y1 + y2) // 2


def shot(folder: str | None, name: str) -> None:
    if not folder:
        return
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, name), "wb") as f:
        f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=60).stdout)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apk", required=True)
    ap.add_argument("--server", required=True, help="адрес сервера, как его видит устройство")
    ap.add_argument("--shots", default=None)
    ap.add_argument("--boot-timeout", type=float, default=900)
    ap.add_argument("--page-timeout", type=float, default=300)
    a = ap.parse_args()

    steps: list[tuple[str, bool, str]] = []

    def step(name: str, fn):  # noqa: ANN001
        try:
            info = fn() or ""
            steps.append((name, True, str(info)))
            print(f"ok    {name} {info}", flush=True)
        except Exception as e:  # noqa: BLE001
            steps.append((name, False, str(e)))
            print(f"FAIL  {name}: {e}", flush=True)
            raise

    try:
        step("устройство загружено", lambda: wait_boot(a.boot_timeout))
        adb("shell", "settings", "put", "global", "window_animation_scale", "0", check=False)
        adb("shell", "input", "keyevent", "KEYCODE_WAKEUP", check=False)
        adb("shell", "wm", "dismiss-keyguard", check=False)
        def install() -> str:
            err = ""
            for _ in range(5):
                try:
                    return adb("install", "-r", "-g", a.apk, timeout=300).strip().splitlines()[-1]
                except RuntimeError as e:
                    err = str(e)
                    time.sleep(20)
            raise RuntimeError(err)

        step("APK установлен", install)
        adb("shell", "pm", "clear", PKG, check=False)
        step("приложение запущено", lambda: adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity").strip().splitlines()[0])

        state: dict[str, ET.Element | None] = {}

        def connect_screen() -> str:
            root, t = wait_text([r"Адрес сервера BlockCode", r"BlockCode server address"], a.page_timeout)
            state["root"] = root
            return t

        step("экран подключения", connect_screen)
        shot(a.shots, "android-1-connect.png")

        def enter_address() -> str:
            root = state["root"]
            field = None
            for n in root.iter("node") if root is not None else []:
                if n.get("class") == "android.widget.EditText":
                    field = n
                    break
            if field is None:
                raise RuntimeError("поле адреса не найдено")
            x, y = center(field)
            adb("shell", "input", "tap", str(x), str(y))
            time.sleep(2)
            adb("shell", "input", "text", a.server.replace(":", "\\:"))
            time.sleep(1)
            adb("shell", "input", "keyevent", "KEYCODE_ENTER")
            return a.server

        step("адрес введён", enter_address)

        def ide() -> str:
            # Страница входа сервера (облачный режим); экрана подключения при этом быть не должно
            _, t = wait_text([r"^Войти$", r"^Вход$", r"^Sign in$", r"^Log in$"], a.page_timeout,
                             absent=[r"Адрес сервера BlockCode", r"BlockCode server address"])
            return t

        step("открыта страница сервера BlockCode", ide)
        shot(a.shots, "android-2-server.png")

        def restart_keeps_server() -> str:
            adb("shell", "am", "force-stop", PKG)
            adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity")
            return ide()

        step("после перезапуска сервер запомнен", restart_keeps_server)
    except Exception:  # noqa: BLE001
        shot(a.shots, "android-fail.png")
        return 1
    finally:
        print(f"итог: {sum(1 for s in steps if s[1])}/{len(steps)} шагов", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
