    [DllImport("dwmapi.dll", EntryPoint="DwmGetWindowAttribute")]
    private static extern int GetFrameBounds(IntPtr h, int attribute, out RECT rect, int size);

    private static bool VisibleRectangle(IntPtr h, out Rectangle bounds) {
        RECT r;
        bounds = Rectangle.Empty;
        if (GetFrameBounds(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(h, out r))
            return false;
        bounds = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
        return bounds.Width > 0 && bounds.Height > 0;
    }

    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT point);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);

    public static bool OwnsInputPoint(IntPtr target, int x, int y) {
        POINT point = new POINT(); point.X = x; point.Y = y;
        IntPtr hit = WindowFromPoint(point);
        return hit != IntPtr.Zero && GetAncestor(hit, 2) == target;
    }

    // Background PrintWindow capture can read an obscured client area. Require
    // only a visible part of the title strip; do not require the entire body.
    public static string ExposureIssue(IntPtr target) {
        if (!IsWindow(target) || !IsWindowVisible(target) || IsIconic(target)) return "窗口已隐藏或最小化";
        int cloaked;
        if (GetForegroundWindow() == IntPtr.Zero ||
            DwmGetWindowAttribute(target, 14, out cloaked, 4) != 0 || cloaked != 0) return "窗口不在当前可用桌面";
        Rectangle frame;
        if (!VisibleRectangle(target, out frame)) return "无法读取窗口边界";
        Rectangle title = new Rectangle(frame.Left, frame.Top, frame.Width, Math.Min(32, frame.Height));
        using (Region exposed = new Region(title))
        using (Region displays = new Region())
        using (var transform = new System.Drawing.Drawing2D.Matrix()) {
            displays.MakeEmpty();
            foreach (var display in System.Windows.Forms.Screen.AllScreens) displays.Union(display.Bounds);
            exposed.Intersect(displays);
            foreach (var entry in SnapshotWindows()) {
                IntPtr above = entry.Handle;
                if (above == target) return exposed.GetRegionScans(transform).Length > 0 ? "" : "微信顶部未露出";
                if (!IsWindowVisible(above) || IsIconic(above)) continue;
                if (DwmGetWindowAttribute(above, 14, out cloaked, 4) == 0 && cloaked != 0) continue;
                Rectangle cover;
                if (VisibleRectangle(above, out cover)) exposed.Exclude(cover);
            }
        }
        return "窗口已变化";
    }

    // Desktop-pixel fallback remains stricter: covered pixels belong to another app.
    public static string FullExposureIssue(IntPtr target) {
        if (!IsWindow(target) || !IsWindowVisible(target) || IsIconic(target)) return "窗口已隐藏或最小化";
        int cloaked;
        if (GetForegroundWindow() == IntPtr.Zero ||
            DwmGetWindowAttribute(target, 14, out cloaked, 4) != 0 || cloaked != 0) return "窗口不在当前可用桌面";
        Rectangle frame;
        if (!VisibleRectangle(target, out frame)) return "无法读取窗口边界";
        using (Region outside = new Region(frame))
        using (var transform = new System.Drawing.Drawing2D.Matrix()) {
            foreach (var display in System.Windows.Forms.Screen.AllScreens) outside.Exclude(display.Bounds);
            if (outside.GetRegionScans(transform).Length > 0) return "部分窗口在屏幕外";
        }
        foreach (var entry in SnapshotWindows()) {
            IntPtr above = entry.Handle;
            if (above == target) return "";
            if (!IsWindowVisible(above) || IsIconic(above)) continue;
            if (DwmGetWindowAttribute(above, 14, out cloaked, 4) == 0 && cloaked != 0) continue;
            Rectangle cover;
            if (VisibleRectangle(above, out cover) && cover.IntersectsWith(frame)) return "有窗口遮挡微信";
        }
        return "窗口已变化";
    }
