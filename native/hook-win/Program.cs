using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace DrtHook;

internal static class Program
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;

    private const uint WM_QUIT = 0x0012;
    private const uint PM_NOREMOVE = 0x0000;
    private static readonly IntPtr HWND_TOPMOST = new(-1);
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOACTIVATE = 0x0010;
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOPMOST = 0x00000008;

    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;

    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_XBUTTONDOWN = 0x020B;
    private const int WM_MOUSEHWHEEL = 0x020E;

    private delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);

    // Keep delegates rooted in static fields to prevent GC collection while hooks are active.
    private static readonly LowLevelProc KeyboardProc = KeyboardHookCallback;
    private static readonly LowLevelProc MouseProc = MouseHookCallback;

    private static readonly BlockingCollection<string> OutputQueue = new(boundedCapacity: 4096);
    private static readonly ConcurrentDictionary<long, int> TopmostGuardGenerations = new();
    // Cumulative offsets from command arrival: 60ms, 180ms, 350ms.
    private static readonly int[] TopmostGuardDelaysMs = new[] { 60, 120, 170 };

    private static IntPtr _keyboardHook = IntPtr.Zero;
    private static IntPtr _mouseHook = IntPtr.Zero;
    private static uint _mainThreadId;
    private static int _quitRequested;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public UIntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
        public uint lPrivate;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool PeekMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool TranslateMessage(ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage(ref MSG lpMsg);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool PostThreadMessage(uint idThread, uint msg, UIntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, [MarshalAs(UnmanagedType.Bool)] bool fAttach);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    public static int Main()
    {
        Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
        _mainThreadId = GetCurrentThreadId();

        // Force-create the main thread message queue before starting background threads
        // so early PostThreadMessage(WM_QUIT) from stdin EOF is never lost.
        PeekMessage(out _, IntPtr.Zero, 0, 0, PM_NOREMOVE);

        var writerThread = new Thread(StdoutWriterLoop)
        {
            IsBackground = true,
            Name = "drt-hook-stdout",
        };
        writerThread.Start();

        var stdinWatcher = new Thread(WatchStdinEof)
        {
            IsBackground = true,
            Name = "drt-hook-stdin",
        };
        stdinWatcher.Start();

        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            RequestQuit();
        };

        IntPtr moduleHandle = GetModuleHandle(null);
        _keyboardHook = SetWindowsHookEx(WH_KEYBOARD_LL, KeyboardProc, moduleHandle, 0);
        if (_keyboardHook == IntPtr.Zero)
        {
            Shutdown(writerThread);
            return 1;
        }

        _mouseHook = SetWindowsHookEx(WH_MOUSE_LL, MouseProc, moduleHandle, 0);
        if (_mouseHook == IntPtr.Zero)
        {
            UninstallHooks();
            Shutdown(writerThread);
            return 1;
        }

        EnqueueLine($"{{\"ev\":\"ready\",\"platform\":\"win32\",\"ts\":{NowEpochMs()}}}");

        try
        {
            while (Volatile.Read(ref _quitRequested) == 0 && GetMessage(out MSG msg, IntPtr.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
        }
        finally
        {
            UninstallHooks();
            Shutdown(writerThread);
        }

        return 0;
    }

    private static IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && lParam != IntPtr.Zero)
        {
            int msg = wParam.ToInt32();
            if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
            {
                int vkCode = Marshal.ReadInt32(lParam);
                string code = MapVirtualKeyToCode(vkCode);
                EnqueueLine($"{{\"ev\":\"kd\",\"code\":\"{code}\",\"ts\":{NowEpochMs()}}}");
            }
            else if (msg == WM_KEYUP || msg == WM_SYSKEYUP)
            {
                int vkCode = Marshal.ReadInt32(lParam);
                string code = MapVirtualKeyToCode(vkCode);
                EnqueueLine($"{{\"ev\":\"ku\",\"code\":\"{code}\",\"ts\":{NowEpochMs()}}}");
            }
        }

        return CallNextHookEx(_keyboardHook, nCode, wParam, lParam);
    }

    private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            int msg = wParam.ToInt32();
            // Strictly ignore high-frequency WM_MOUSEMOVE events.
            if (msg != WM_MOUSEMOVE && IsDiscretePointerMessage(msg))
            {
                EnqueueLine($"{{\"ev\":\"ptr\",\"ts\":{NowEpochMs()}}}");
            }
        }

        return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
    }

    private static bool IsDiscretePointerMessage(int msg)
    {
        return msg == WM_LBUTTONDOWN
            || msg == WM_RBUTTONDOWN
            || msg == WM_MBUTTONDOWN
            || msg == WM_XBUTTONDOWN
            || msg == WM_MOUSEWHEEL
            || msg == WM_MOUSEHWHEEL;
    }

    private static string MapVirtualKeyToCode(int vkCode)
    {
        if (vkCode >= 0x41 && vkCode <= 0x5A)
        {
            return $"Key{(char)vkCode}";
        }

        if (vkCode >= 0x30 && vkCode <= 0x39)
        {
            return $"Digit{(char)vkCode}";
        }

        return vkCode switch
        {
            0x11 => "ControlLeft",
            0xA2 => "ControlLeft",
            0xA3 => "ControlRight",
            0x12 => "AltLeft",
            0xA4 => "AltLeft",
            0xA5 => "AltRight",
            0x10 => "ShiftLeft",
            0xA0 => "ShiftLeft",
            0xA1 => "ShiftRight",
            0x5B => "MetaLeft",
            0x5C => "MetaRight",
            0x09 => "Tab",
            0x1B => "Escape",
            0x20 => "Space",
            0x0D => "Enter",
            0x08 => "Backspace",
            _ => $"Key_{vkCode}",
        };
    }

    private static void EnqueueLine(string line)
    {
        try
        {
            OutputQueue.TryAdd(line);
        }
        catch (InvalidOperationException)
        {
            // Queue already completed during shutdown.
        }
    }

    private static void StdoutWriterLoop()
    {
        try
        {
            foreach (string line in OutputQueue.GetConsumingEnumerable())
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
        }
        catch
        {
            // Parent closed stdout pipe; request clean shutdown.
            RequestQuit();
        }
    }

    private static void WatchStdinEof()
    {
        // Initialize this thread's Win32 message queue so AttachThreadInput always succeeds.
        PeekMessage(out _, IntPtr.Zero, 0, 0, PM_NOREMOVE);
        try
        {
            using var reader = new StreamReader(
                Console.OpenStandardInput(),
                new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
                detectEncodingFromByteOrderMarks: false,
                bufferSize: 1024,
                leaveOpen: true);

            string? line;
            while ((line = reader.ReadLine()) != null)
            {
                if (TryParseWindowCommand(line, out string cmd, out long hwnd) && hwnd > 0)
                {
                    IntPtr target = new IntPtr(hwnd);
                    if (cmd == "focus")
                    {
                        ForceForegroundWindow(target);
                        ScheduleTopmostGuard(hwnd);
                    }
                    else if (cmd == "topmost")
                    {
                        EnsureTopmostIfVisible(target);
                        ScheduleTopmostGuard(hwnd);
                    }
                }
            }
        }
        catch
        {
            // Treat broken stdin pipe as parent exit.
        }
        finally
        {
            RequestQuit();
        }
    }

    private static bool TryParseWindowCommand(string line, out string cmd, out long hwnd)
    {
        cmd = string.Empty;
        hwnd = 0;
        if (string.IsNullOrWhiteSpace(line))
        {
            return false;
        }

        if (line.IndexOf("\"cmd\"", StringComparison.Ordinal) < 0)
        {
            return false;
        }

        if (line.IndexOf("\"focus\"", StringComparison.Ordinal) >= 0)
        {
            cmd = "focus";
        }
        else if (line.IndexOf("\"topmost\"", StringComparison.Ordinal) >= 0)
        {
            cmd = "topmost";
        }
        else
        {
            return false;
        }

        int hwndKeyIdx = line.IndexOf("\"hwnd\"", StringComparison.Ordinal);
        if (hwndKeyIdx < 0)
        {
            return false;
        }

        int colonIdx = line.IndexOf(':', hwndKeyIdx + 6);
        if (colonIdx < 0)
        {
            return false;
        }

        int pos = colonIdx + 1;
        while (pos < line.Length && char.IsWhiteSpace(line[pos]))
        {
            pos++;
        }

        int start = pos;
        while (pos < line.Length && line[pos] >= '0' && line[pos] <= '9')
        {
            pos++;
        }

        if (pos == start)
        {
            return false;
        }

        return long.TryParse(
            line.AsSpan(start, pos - start),
            NumberStyles.None,
            CultureInfo.InvariantCulture,
            out hwnd) && hwnd > 0;
    }

    private static void ForceForegroundWindow(IntPtr targetHwnd)
    {
        if (targetHwnd == IntPtr.Zero || !IsWindow(targetHwnd))
        {
            return;
        }

        uint currentThreadId = GetCurrentThreadId();
        IntPtr fgHwnd = GetForegroundWindow();
        uint fgThreadId = fgHwnd != IntPtr.Zero ? GetWindowThreadProcessId(fgHwnd, out _) : 0;
        uint targetThreadId = GetWindowThreadProcessId(targetHwnd, out _);

        bool attachedCurrentToFg = false;
        bool attachedTargetToFg = false;
        bool attachedCurrentToTarget = false;

        try
        {
            if (fgThreadId != 0 && fgThreadId != currentThreadId)
            {
                attachedCurrentToFg = AttachThreadInput(currentThreadId, fgThreadId, true);
            }

            if (fgThreadId != 0 && targetThreadId != 0 && targetThreadId != fgThreadId)
            {
                attachedTargetToFg = AttachThreadInput(targetThreadId, fgThreadId, true);
            }

            if (targetThreadId != 0 && targetThreadId != currentThreadId && !attachedCurrentToFg)
            {
                attachedCurrentToTarget = AttachThreadInput(currentThreadId, targetThreadId, true);
            }

            SetWindowPos(targetHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            BringWindowToTop(targetHwnd);
            SetForegroundWindow(targetHwnd);
        }
        catch
        {
            // Best-effort foreground handoff; never crash hook process.
        }
        finally
        {
            if (attachedCurrentToTarget)
            {
                AttachThreadInput(currentThreadId, targetThreadId, false);
            }

            if (attachedTargetToFg)
            {
                AttachThreadInput(targetThreadId, fgThreadId, false);
            }

            if (attachedCurrentToFg)
            {
                AttachThreadInput(currentThreadId, fgThreadId, false);
            }
        }
    }

    private static void EnsureTopmostIfVisible(IntPtr targetHwnd)
    {
        if (targetHwnd == IntPtr.Zero || !IsWindow(targetHwnd) || !IsWindowVisible(targetHwnd))
        {
            return;
        }

        int exStyle = GetWindowLong(targetHwnd, GWL_EXSTYLE);
        if ((exStyle & WS_EX_TOPMOST) == 0)
        {
            SetWindowPos(targetHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }

    private static void ScheduleTopmostGuard(long hwnd)
    {
        int gen = TopmostGuardGenerations.AddOrUpdate(hwnd, 1, static (_, prev) => prev + 1);
        _ = Task.Run(async () =>
        {
            try
            {
                IntPtr target = new IntPtr(hwnd);
                foreach (int delayMs in TopmostGuardDelaysMs)
                {
                    await Task.Delay(delayMs).ConfigureAwait(false);
                    if (Volatile.Read(ref _quitRequested) != 0)
                    {
                        return;
                    }
                    if (!TopmostGuardGenerations.TryGetValue(hwnd, out int currentGen) || currentGen != gen)
                    {
                        return;
                    }
                    if (!IsWindow(target) || !IsWindowVisible(target))
                    {
                        return;
                    }
                    EnsureTopmostIfVisible(target);
                }
            }
            catch
            {
                // Best-effort topmost guard; never crash hook process.
            }
        });
    }

    private static void RequestQuit()
    {
        Interlocked.Exchange(ref _quitRequested, 1);
        if (_mainThreadId != 0)
        {
            PostThreadMessage(_mainThreadId, WM_QUIT, UIntPtr.Zero, IntPtr.Zero);
        }
    }

    private static void UninstallHooks()
    {
        if (_keyboardHook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_keyboardHook);
            _keyboardHook = IntPtr.Zero;
        }

        if (_mouseHook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_mouseHook);
            _mouseHook = IntPtr.Zero;
        }
    }

    private static void Shutdown(Thread writerThread)
    {
        OutputQueue.CompleteAdding();
        writerThread.Join(millisecondsTimeout: 300);
    }

    private static long NowEpochMs()
    {
        return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }
}
