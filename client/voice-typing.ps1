param([Parameter(Mandatory=$true)][Int64]$WindowHandle, [switch]$CheckOnly)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class LumaVoiceTyping {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

    public static bool Ready(long handle) {
        return GetForegroundWindow().ToInt64() == handle &&
            GetAsyncKeyState(0x11) >= 0 && GetAsyncKeyState(0x12) >= 0 &&
            GetAsyncKeyState(0x10) >= 0 && GetAsyncKeyState(0x5b) >= 0;
    }
    public static void Open() {
        keybd_event(0x5b, 0, 0, UIntPtr.Zero);
        try {
            keybd_event(0x48, 0, 0, UIntPtr.Zero);
            keybd_event(0x48, 0, 2, UIntPtr.Zero);
        } finally { keybd_event(0x5b, 0, 2, UIntPtr.Zero); }
    }
}
'@
if (-not [LumaVoiceTyping]::Ready($WindowHandle)) { exit 2 }
if (-not $CheckOnly) { [LumaVoiceTyping]::Open() }
