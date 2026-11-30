param(
    [Parameter(Mandatory)][long]$LumaHandle,
    [Parameter(Mandatory)][int]$LumaPid,
    [switch]$Once,
    [switch]$WaitForWechatMove
)

$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class LumaWechatDock {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
    [StructLayout(LayoutKind.Sequential)]
    private struct GuiThreadInfo {
        public int Size;
        public uint Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public Rect CaretRect;
    }
    private delegate bool EnumProc(IntPtr hwnd, IntPtr data);

    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint id);
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int count);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("dwmapi.dll", EntryPoint="DwmGetWindowAttribute")]
    private static extern int GetFrameBounds(IntPtr hwnd, int kind, out Rect bounds, int size);
    [DllImport("dwmapi.dll", EntryPoint="DwmGetWindowAttribute")]
    private static extern int GetCloaked(IntPtr hwnd, int kind, out int value, int size);
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);

    public static void UsePhysicalCoordinates() { SetThreadDpiAwarenessContext(new IntPtr(-4)); }
    public static uint Owner(IntPtr hwnd) { uint id; GetWindowThreadProcessId(hwnd, out id); return id; }
    public static bool IsMoving(IntPtr hwnd) {
        uint id;
        uint thread = GetWindowThreadProcessId(hwnd, out id);
        var info = new GuiThreadInfo { Size = Marshal.SizeOf(typeof(GuiThreadInfo)) };
        return thread != 0 && GetGUIThreadInfo(thread, ref info) && (info.Flags & 2) != 0 && info.MoveSize == hwnd;
    }
    public static string Title(IntPtr hwnd) {
        var title = new StringBuilder(128);
        GetWindowText(hwnd, title, title.Capacity);
        return title.ToString();
    }
    public static IntPtr[] Windows() {
        var windows = new List<IntPtr>();
        EnumWindows((hwnd, data) => { windows.Add(hwnd); return true; }, IntPtr.Zero);
        return windows.ToArray();
    }
    public static bool VisibleFrame(IntPtr hwnd, out Rect rect) {
        rect = new Rect();
        int cloaked;
        return IsWindowVisible(hwnd) && !IsIconic(hwnd)
            && GetCloaked(hwnd, 14, out cloaked, sizeof(int)) == 0 && cloaked == 0
            && GetFrameBounds(hwnd, 9, out rect, Marshal.SizeOf(typeof(Rect))) == 0;
    }
    public static Rect WorkArea(IntPtr hwnd) {
        var info = new MonitorInfo();
        info.Size = Marshal.SizeOf(typeof(MonitorInfo));
        if (!GetMonitorInfo(MonitorFromWindow(hwnd, 2), ref info)) throw new InvalidOperationException();
        return info.Work;
    }
}
'@

[LumaWechatDock]::UsePhysicalCoordinates()
$panel = [IntPtr]::new($LumaHandle)
$wechat = [IntPtr]::Zero
$wechatOwner = 0
$mainTitle = [string][char]0x5fae + [char]0x4fe1
$isDocked = $false
$lastDockedBounds = [LumaWechatDock+Rect]::new()
$moveStarted = $null
$detachedAt = $null
$waitForAnchor = $WaitForWechatMove.IsPresent -and -not $Once

function Move-ReplyPanel {
    $wx = [LumaWechatDock+Rect]::new()
    $visible = [LumaWechatDock+Rect]::new()
    $outer = [LumaWechatDock+Rect]::new()
    if (-not [LumaWechatDock]::VisibleFrame($wechat, [ref]$wx) -or
        -not [LumaWechatDock]::VisibleFrame($panel, [ref]$visible) -or
        -not [LumaWechatDock]::GetWindowRect($panel, [ref]$outer)) { return $false }
    $work = [LumaWechatDock]::WorkArea($wechat)
    $scale = [Math]::Max(1, [LumaWechatDock]::GetDpiForWindow($wechat) / 96.0)
    $wide = [int](500 * $scale)
    $minimum = [int](320 * $scale)
    $available = $work.Right - $wx.Right
    $height = $wx.Bottom - $wx.Top
    if ($height -le 0) { return $false }
    # Keep the physical seam even while the user moves WeChat across a work-area boundary.
    $width = [Math]::Max($minimum, [Math]::Min($wide, $available))
    $x = $wx.Right
    if ([Math]::Abs($x - $visible.Left) -gt 1 -or [Math]::Abs($wx.Top - $visible.Top) -gt 1 -or
        [Math]::Abs($width - ($visible.Right - $visible.Left)) -gt 1 -or
        [Math]::Abs($height - ($visible.Bottom - $visible.Top)) -gt 1) {
        $leftInset = $visible.Left - $outer.Left
        $topInset = $visible.Top - $outer.Top
        $outerWidth = $width + $leftInset + $outer.Right - $visible.Right
        $outerHeight = $height + $topInset + $outer.Bottom - $visible.Bottom
        return [LumaWechatDock]::SetWindowPos($panel, [IntPtr]::Zero,
            ($x - $leftInset), ($wx.Top - $topInset), $outerWidth, $outerHeight, 0x0014)
    }
    return $true
}

do {
    if ([LumaWechatDock]::Owner($panel) -ne $LumaPid) { break }
    # A second signed-in WeChat can own the foreground even if the old HWND still exists.
    $front = [LumaWechatDock]::GetForegroundWindow()
    if ($front -ne $wechat -and [LumaWechatDock]::Title($front) -in @($mainTitle, 'WeChat', 'Weixin')) {
        $frontOwner = [LumaWechatDock]::Owner($front)
        $frontProcess = Get-Process -Id $frontOwner -ErrorAction SilentlyContinue
        $frontBounds = [LumaWechatDock+Rect]::new()
        if ($frontProcess.ProcessName -in @('Weixin', 'WeChat') -and
            [LumaWechatDock]::VisibleFrame($front, [ref]$frontBounds) -and
            $frontBounds.Right - $frontBounds.Left -ge 360 -and $frontBounds.Bottom - $frontBounds.Top -ge 440) {
            $wechat = $front
            $wechatOwner = $frontOwner
            if ($null -ne $detachedAt) { $detachedAt = $frontBounds }
        }
    }
    if ($wechatOwner -and [LumaWechatDock]::Owner($wechat) -ne $wechatOwner) {
        $wechat = [IntPtr]::Zero
        $wechatOwner = 0
    }
    if (-not $wechatOwner) {
        $owners = @(Get-Process -Name Weixin, WeChat -ErrorAction SilentlyContinue).Id
        foreach ($candidate in [LumaWechatDock]::Windows()) {
            $ownerId = [LumaWechatDock]::Owner($candidate)
            if ($ownerId -notin $owners) { continue }
            if ([LumaWechatDock]::Title($candidate) -notin @($mainTitle, 'WeChat', 'Weixin')) { continue }
            $rect = [LumaWechatDock+Rect]::new()
            if (-not [LumaWechatDock]::VisibleFrame($candidate, [ref]$rect) -or
                $rect.Right - $rect.Left -lt 360 -or $rect.Bottom - $rect.Top -lt 440) { continue }
            $wechat = $candidate
            $wechatOwner = $ownerId
            break
        }
    }
    if ([LumaWechatDock]::IsZoomed($panel)) { break }
    if ([LumaWechatDock]::IsIconic($panel)) {
        Start-Sleep -Milliseconds 300
        continue
    }
    if ($isDocked -and [LumaWechatDock]::IsMoving($panel)) {
        if ($null -eq $moveStarted) {
            $moveStarted = $lastDockedBounds
        }
        Start-Sleep -Milliseconds 60
        continue
    }
    if ($null -ne $moveStarted) {
        $after = [LumaWechatDock+Rect]::new()
        [void][LumaWechatDock]::GetWindowRect($panel, [ref]$after)
        $threshold = 28 * [Math]::Max(1, [LumaWechatDock]::GetDpiForWindow($panel) / 96.0)
        if ([Math]::Abs($after.Left - $moveStarted.Left) -gt $threshold -or
            [Math]::Abs($after.Top - $moveStarted.Top) -gt $threshold) {
            $anchor = [LumaWechatDock+Rect]::new()
            if ([LumaWechatDock]::VisibleFrame($wechat, [ref]$anchor)) {
                $detachedAt = $anchor
                $isDocked = $false
                Write-Output 'detached'
            }
        }
        $moveStarted = $null
    }
    if ($waitForAnchor) {
        $anchor = [LumaWechatDock+Rect]::new()
        if ($wechatOwner -and [LumaWechatDock]::VisibleFrame($wechat, [ref]$anchor)) {
            $detachedAt = $anchor
            $waitForAnchor = $false
        } else {
            Start-Sleep -Milliseconds 250
            continue
        }
    }
    if ($null -ne $detachedAt) {
        $now = [LumaWechatDock+Rect]::new()
        if (-not [LumaWechatDock]::VisibleFrame($wechat, [ref]$now) -or
            ([Math]::Abs($now.Left - $detachedAt.Left) -le 3 -and
             [Math]::Abs($now.Top - $detachedAt.Top) -le 3)) {
            Start-Sleep -Milliseconds 50
            continue
        }
        $detachedAt = $null
    }
    $fits = $wechatOwner -and (Move-ReplyPanel)
    if ($fits) { [void][LumaWechatDock]::GetWindowRect($panel, [ref]$lastDockedBounds) }
    if ($Once -and $fits) {
        $wx = [LumaWechatDock+Rect]::new()
        $visible = [LumaWechatDock+Rect]::new()
        [void][LumaWechatDock]::VisibleFrame($wechat, [ref]$wx)
        [void][LumaWechatDock]::VisibleFrame($panel, [ref]$visible)
        [ordered]@{ wechat = $wx; replyPanel = $visible } | ConvertTo-Json -Compress -Depth 5
    } elseif ($fits -and -not $isDocked) {
        $isDocked = $true
        Write-Output 'docked'
    }
    if (-not $Once) { if ($fits) { Start-Sleep -Milliseconds 30 } else { Start-Sleep -Milliseconds 180 } }
} while (-not $Once)
