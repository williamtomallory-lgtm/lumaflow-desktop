    [StructLayout(LayoutKind.Sequential)] public struct PLACEMENT_V08 {
        public int Length, Flags, ShowCommand; public POINT MinPosition, MaxPosition; public RECT NormalPosition;
    }
    [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr window, ref PLACEMENT_V08 placement);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out RECT bounds);
    [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr window, ref POINT point);
    [DllImport("user32.dll")] private static extern IntPtr ChildWindowFromPointEx(IntPtr parent, POINT point, uint flags);
    [DllImport("user32.dll", EntryPoint="PostMessageW")] private static extern bool PostMessageV08(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    private static IntPtr PackPointV08(int x, int y) { return new IntPtr(unchecked((int)(((uint)(ushort)y << 16) | (uint)(ushort)x))); }
    public static bool ManagedClientClickV08(IntPtr window, double nx, double ny) {
        if (!IsWindow(window) || nx < 0 || nx > 1 || ny < 0 || ny > 1) return false;
        RECT outer, client; if (!GetWindowRect(window,out outer) || !GetClientRect(window,out client)) return false;
        POINT screen=new POINT();screen.X=outer.Left+(int)((outer.Right-outer.Left)*nx);screen.Y=outer.Top+(int)((outer.Bottom-outer.Top)*ny);POINT point=screen;
        if(!ScreenToClient(window,ref point) || point.X<0 || point.Y<0 || point.X>=client.Right || point.Y>=client.Bottom) return false;
        IntPtr destination=window;
        for(int depth=0;depth<8;depth++) {
            IntPtr child=ChildWindowFromPointEx(destination,point,7);
            if(child==IntPtr.Zero || child==destination)break;
            if(GetAncestor(child,2)!=window)return false;
            destination=child;point=screen;if(!ScreenToClient(destination,ref point))return false;
        }
        IntPtr packed=PackPointV08(point.X,point.Y);
        return PostMessageV08(destination,0x0200,IntPtr.Zero,packed) && PostMessageV08(destination,0x0201,new IntPtr(1),packed) && PostMessageV08(destination,0x0202,IntPtr.Zero,packed);
    }
    public static bool ManagedWheelV08(IntPtr window,int x,int y,int delta) {
        return IsWindow(window) && PostMessageV08(window,0x020A,new IntPtr(unchecked(delta<<16)),PackPointV08(x,y));
    }
