"""Windows smoke test for the disposable, already running desktop under test.

Address only HWNDs owned by the subprocess we started. No clicks, keyboard
injection, or user profile parameters. Hosted agents do not always expose an
Explorer notification area. In that case we still test close and relaunch.
"""
import ctypes
import os
import subprocess
import time
from ctypes import wintypes


def verify_resident(proc, executable, env=None):
    if os.name != "nt":
        raise RuntimeError("Windows GUI only")
    ui = ctypes.windll.user32
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    ui.EnumWindows.argtypes = [callback, wintypes.LPARAM]
    ui.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    ui.IsWindowVisible.argtypes = [wintypes.HWND]
    ui.IsIconic.argtypes = [wintypes.HWND]
    ui.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    ui.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    ui.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    handles = {}

    @callback
    def collect(hwnd, _):
        owner = wintypes.DWORD()
        ui.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == proc.pid:
            name = ctypes.create_unicode_buffer(256)
            ui.GetClassNameW(hwnd, name, len(name))
            handles[hwnd] = (name.value, ui.IsWindowVisible(hwnd) != 0)
        return True

    def windows():
        if proc.poll() is not None:
            raise RuntimeError("Primary desktop process exited unexpectedly")
        handles.clear()
        ui.EnumWindows(collect, 0)
        return handles

    def wait(predicate, label, seconds=10, required=True):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if predicate(windows()):
                return True
            time.sleep(0.1)
        if required:
            raise RuntimeError("Desktop state did not change: " + label)
        return False

    def send(hwnd, msg, data=0):
        if hwnd not in windows() or not ui.PostMessageW(hwnd, msg, 0, data):
            raise RuntimeError("Missing test-owned desktop window")

    candidates = [hwnd for hwnd, (_, on) in windows().items() if on and ui.GetWindowTextLengthW(hwnd)]
    if not candidates:
        raise RuntimeError("Production window is missing")
    main = candidates[0]
    tray = next((h for h, (name, _) in handles.items() if name == "tray_icon_app"), None)
    if not tray:
        print("No native tray in this session; checking duplicate launch only.")
    else:
        send(main, 0x0010)  # WM_CLOSE
        wait(lambda w: main in w and not w[main][1], "hide to tray")
    # An ordinary second launch must return, without touching the first database.
    subprocess.run([str(executable)], env=env, cwd=executable.parent,
                   stdin=subprocess.DEVNULL, check=True, timeout=20)
    wait(lambda w: main in w and w[main][1] and not ui.IsIconic(main), "raise original")
    print("PASS: second launch returned to the same production window")
    if not tray:
        return
    # tray-icon 0.27's private shell callback. Explorer may not provide an icon
    # rectangle on headless hosts. Use right-click as a capability check first.
    send(main, 0x0010)
    wait(lambda w: main in w and not w[main][1], "second hide")
    popup = lambda w: any(name == "#32768" and on for name, on in w.values())
    send(tray, 6002, 0x0205)  # WM_RBUTTONUP
    if not wait(popup, "tray context menu", seconds=2, required=False):
        print("Shell menu unavailable on this host; tray mouse test skipped.")
        return
    if windows()[main][1]:
        raise RuntimeError("Right-click raised the workspace")
    send(tray, 0x001F)  # WM_CANCELMODE, dismiss the test process's native menu.
    wait(lambda w: not popup(w), "dismiss context menu")
    send(tray, 6002, 0x0202)  # WM_LBUTTONUP
    wait(lambda w: main in w and w[main][1], "left-click restores workspace")
    if popup(windows()):
        raise RuntimeError("Left-click displayed a context menu")
    print("PASS: right-click menu only, left-click restores without a menu")
