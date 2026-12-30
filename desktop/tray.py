"""Native tray controls and notification icon owned by the Windows server."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
import winreg

import service
import update

user = c.WinDLL("user32", use_last_error=True)
shell = c.WinDLL("shell32", use_last_error=True)
kernel = c.WinDLL("kernel32", use_last_error=True)
Handle = w.HANDLE
Text = w.LPCWSTR
UInt = w.UINT
Int = c.c_int
Pointer = c.c_void_p
Result = c.c_ssize_t
WParam = c.c_size_t
WindowProc = c.WINFUNCTYPE(Result, Handle, UInt, WParam, Result)


class WindowClass(c.Structure):
    _fields_ = [("style", UInt), ("proc", WindowProc), ("clsExtra", Int), ("wndExtra", Int),
                ("instance", Handle), ("icon", Handle), ("cursor", Handle), ("background", Handle),
                ("menu", Text), ("name", Text)]


class NotifyIcon(c.Structure):
    # NOTIFYICONDATAW V2 ends after dwInfoFlags.
    _fields_ = [("size", w.DWORD), ("window", Handle), ("id", UInt), ("flags", UInt),
                ("callback", UInt), ("icon", Handle), ("tip", w.WCHAR * 128),
                ("state", w.DWORD), ("mask", w.DWORD), ("info", w.WCHAR * 256),
                ("timeout", UInt), ("title", w.WCHAR * 64), ("infoFlags", w.DWORD)]


def bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.restype, fn.argtypes = result, args
    return fn


create = bind(user, "CreateWindowExW", Handle, w.DWORD, Text, Text, w.DWORD,
              Int, Int, Int, Int, Handle, Handle, Handle, Pointer)
default_proc = bind(user, "DefWindowProcW", Result, Handle, UInt, WParam, Result)
send = bind(user, "SendMessageW", Result, Handle, UInt, WParam, Result)
post = bind(user, "PostMessageW", w.BOOL, Handle, UInt, WParam, Result)
show = bind(user, "ShowWindow", w.BOOL, Handle, Int)
window_style = bind(user, "GetWindowLongW", w.LONG, Handle, Int)
foreground = bind(user, "SetForegroundWindow", w.BOOL, Handle)
set_text = bind(user, "SetWindowTextW", w.BOOL, Handle, Text)
destroy = bind(user, "DestroyWindow", w.BOOL, Handle)
dialog = bind(user, "MessageBoxW", Int, Handle, Text, Text, UInt)
notify = bind(shell, "Shell_NotifyIconW", w.BOOL, w.DWORD, c.POINTER(NotifyIcon))
menu_create = bind(user, "CreatePopupMenu", Handle)
menu_append = bind(user, "AppendMenuW", w.BOOL, Handle, UInt, WParam, Text)
menu_track = bind(user, "TrackPopupMenu", UInt, Handle, UInt, Int, Int, Int, Handle, Pointer)
menu_destroy = bind(user, "DestroyMenu", w.BOOL, Handle)
instance = bind(kernel, "GetModuleHandleW", Handle, Text)(None)
stock_font = bind(c.windll.gdi32, "GetStockObject", Handle, Int)(17)
icon_file = Path(__file__).with_name("layaider.ico")
RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
WM_TRAY, WM_FINISH, WM_PANEL = 0x8001, 0x8002, 0x8003
WS_EX_TOOLWINDOW = 0x80
WS_EX_APPWINDOW = 0x40000
GWL_EXSTYLE = -20
SW_HIDE, SW_SHOW = 0, 5
OPEN, SETTINGS, RESTART, EXIT, AUTOSTART, PANEL, UPDATES, CHECKS = range(101, 109)
TASKBAR_CREATED = user.RegisterWindowMessageW("TaskbarCreated")


def startup(toggle=False):
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN, 0, winreg.KEY_READ | winreg.KEY_SET_VALUE) as key:
        try:
            winreg.QueryValueEx(key, "Layaider")
            enabled = True
        except FileNotFoundError:
            enabled = False
        if toggle:
            if enabled:
                winreg.DeleteValue(key, "Layaider")
            else:
                winreg.SetValueEx(key, "Layaider", 0, winreg.REG_SZ,
                                 subprocess.list2cmdline(launcher("wake")))
            enabled = not enabled
        return enabled


def launcher(action):
    return [str(Path(sys.executable).with_name("pythonw.exe")), "-B", "-X", "utf8",
            str(Path(__file__).with_name("host.py")), action]


class Controls:
    def __init__(self, owner):
        self.owner = owner
        self.address = service.url(owner.record["host"], owner.record["port"])
        self.window = None
        self.icon_visible = False
        self.ready = threading.Event()
        self.thread = threading.Thread(target=self.run, name="Layaider controls", daemon=True)

    def start(self):
        self.thread.start()
        self.ready.wait(5)

    def close(self):
        if self.window:
            post(self.window, WM_FINISH, 0, 0)
            self.thread.join(3)

    def show_panel(self):
        # Only the window's thread should change visibility.
        hwnd = self.window
        return bool(hwnd and post(hwnd, WM_PANEL, 0, 0))

    def tray_only(self):
        style = window_style(self.window, GWL_EXSTYLE)
        return bool(style & WS_EX_TOOLWINDOW and not style & WS_EX_APPWINDOW)

    def status(self):
        if self.owner.upgrade.locked():
            return "Updating Windows · "+self.owner.updater.get("phase","Preparing")
        if self.owner.tasks:
            return "Running · %d server request(s) in progress" % self.owner.tasks
        seconds = int(time.monotonic() - self.owner.started)
        return "Running   ·   %s   ·   %dh %02dm %02ds" % (
            self.address, seconds // 3600, seconds // 60 % 60, seconds % 60)

    def add_icon(self):
        self.icon_visible = bool(notify(0, c.byref(self.tray)))

    def menu(self):
        point = w.POINT()
        user.GetCursorPos(c.byref(point))
        menu = menu_create()
        try:
            menu_append(menu, 1, 0, self.status())
            menu_append(menu, 0x800, 0, None)
            menu_append(menu, 0, OPEN, "Open dashboard")
            menu_append(menu, 0, PANEL, "Show server controls")
            menu_append(menu, 0, SETTINGS, "Desktop setup")
            tag = self.owner.available
            menu_append(menu, 0, UPDATES, "Update to " + tag if tag else "Windows updates")
            menu_append(menu, 8 if self.owner.checks else 0, CHECKS, "Check daily while server runs")
            menu_append(menu, 8 if startup() else 0, AUTOSTART, "Start with Windows")
            menu_append(menu, 0x800, 0, None)
            menu_append(menu, 0, RESTART, "Restart server")
            menu_append(menu, 0, EXIT, "Stop server and exit")
            foreground(self.window)
            selected = menu_track(menu, 0x102, point.x, point.y, 0, self.window, None)
            post(self.window, 0, 0, 0)
        finally:
            menu_destroy(menu)
        if selected:
            self.command(selected)

    def command(self, item):
        if item == PANEL:
            show(self.window, SW_SHOW)
            foreground(self.window)
        elif item == OPEN:
            webbrowser.open(self.address + "/")
        elif item == UPDATES:
            webbrowser.open(self.address + "/?windowsUpdates=1#status")
        elif item == CHECKS:
            try:
                self.owner.set_checks(not self.owner.checks)
            except OSError:
                webbrowser.open(self.address + "/?windowsUpdates=1#status")
        elif item == SETTINGS:
            subprocess.Popen(launcher("settings"))
        elif item == AUTOSTART:
            send(self.checkbox, 0xF1, int(startup(True)), 0)
        elif item in (RESTART, EXIT):
            action = "restart" if item == RESTART else "stop"
            active = self.owner.active_aider()
            prompt = "Restart the Layaider server?" if item == RESTART else "Stop the server and exit Layaider?"
            if active:
                prompt += "\n\nThis will also end your running Aider session."
            if dialog(self.window, prompt, "Layaider", 0x134) == 6:
                error = self.owner.request(action, active)
                if error:
                    dialog(self.window, error, "Layaider", 0x30)

    def dispatch(self, hwnd, message, wp, lp):
        try:
            if message == WM_FINISH:
                destroy(hwnd)
            elif message == 2:  # WM_DESTROY
                if self.icon_visible:
                    notify(2, c.byref(self.tray))
                self.icon_visible = False
                self.window = None
                user.PostQuitMessage(0)
            elif message == WM_PANEL:
                self.command(PANEL)
            elif message == 0x10 or (message == 0x112 and (wp & 0xfff0) == 0xf020):
                # Closing or minimizing the panel never ends an active session.
                show(hwnd, SW_HIDE)
            elif message == 0x111:
                self.command(wp & 0xffff)
            elif message == WM_TRAY:
                if lp == 0x205:  # right button up
                    self.menu()
                elif lp == 0x202:
                    self.command(PANEL)
            elif TASKBAR_CREATED and message == TASKBAR_CREATED:
                self.add_icon()
            elif message == 0x113:
                set_text(self.label, self.status())
                tip="Layaider server · "+(self.status() if self.owner.tasks or self.owner.upgrade.locked() else self.address)
                if self.icon_visible and self.tray.tip!=tip[:127]:
                    self.tray.tip=tip[:127]
                    notify(1,c.byref(self.tray))
                if not self.icon_visible:
                    self.add_icon()
            else:
                return default_proc(hwnd, message, wp, lp)
        except Exception as exc:
            traceback.print_exc()
            dialog(hwnd, str(exc), "Layaider", 0x30)
        return 0

    def child(self, kind, label, x, y, width, height, item=0, style=0):
        flags = 0x50000000 | style
        if kind == "BUTTON":
            flags |= 0x10000  # WS_TABSTOP
        handle = create(0, kind, label, flags, x, y, width, height, self.window, item, instance, None)
        if not handle:
            raise c.WinError(c.get_last_error())
        send(handle, 0x30, stock_font, 1)
        return handle

    def run(self):
        try:
            shell.SetCurrentProcessExplicitAppUserModelID("Layaider.Desktop.Server")
            load = bind(user, "LoadImageW", Handle, Handle, Text, UInt, Int, Int, UInt)
            icon = load(None, str(icon_file), 1, 32, 32, 0x10)
            if not icon:
                icon = bind(user, "LoadIconW", Handle, Handle, Pointer)(None, 32512)
            cursor = bind(user, "LoadCursorW", Handle, Handle, Pointer)(None, 32512)
            callback = WindowProc(self.dispatch)
            cls = WindowClass(0, callback, 0, 0, instance, icon, cursor, 16, None, "LayaiderServer")
            if not user.RegisterClassW(c.byref(cls)):
                raise c.WinError(c.get_last_error())
            # This is a tray utility, including while its panel is visible.
            self.window = create(WS_EX_TOOLWINDOW, cls.name, "Layaider server  ·  v" + update.VERSION,
                                 0xCA0000, -2147483648, 0, 450, 225, None, None, instance, None)
            if not self.window:
                raise c.WinError(c.get_last_error())
            self.label = self.child("STATIC", self.status(), 18, 14, 400, 22)
            self.child("BUTTON", "Open dashboard", 16, 41, 196, 34, OPEN)
            self.child("BUTTON", "Desktop setup", 220, 41, 196, 34, SETTINGS)
            self.child("BUTTON", "Restart server", 16, 82, 196, 34, RESTART)
            self.child("BUTTON", "Stop server and exit", 220, 82, 196, 34, EXIT)
            self.checkbox = self.child("BUTTON", "Start with Windows", 18, 130, 385, 24, AUTOSTART, 2)
            self.tray = NotifyIcon()
            self.tray.size = NotifyIcon.infoFlags.offset + 4
            self.tray.window, self.tray.id, self.tray.icon = self.window, 1, icon
            self.tray.flags, self.tray.callback = 7, WM_TRAY
            self.tray.tip = "Layaider server · " + self.address
            self.add_icon()
            # Consume STARTUPINFO's initial SW_HIDE now so the first tray click works.
            show(self.window, SW_HIDE)
            send(self.checkbox, 0xF1, int(startup()), 0)
            bind(user, "SetTimer", WParam, Handle, WParam, UInt, Pointer)(self.window, 1, 1000, None)
            self.ready.set()
            msg = w.MSG()
            is_dialog = bind(user, "IsDialogMessageW", w.BOOL, Handle, c.POINTER(w.MSG))
            while user.GetMessageW(c.byref(msg), None, 0, 0) > 0:
                if not is_dialog(self.window, c.byref(msg)):
                    user.TranslateMessage(c.byref(msg))
                    user.DispatchMessageW(c.byref(msg))
        except Exception:
            traceback.print_exc()
        finally:
            if self.window:
                destroy(self.window)
            self.ready.set()
