    // Recognition preview scrolls only the verified WeChat client, without
    // activating it or sending desktop mouse/keyboard input.
    public static bool RecognitionWheel(IntPtr window, double nx, double ny, int delta) {
        if (!IsWindow(window) || !IsWindowVisible(window) || IsIconic(window) ||
            nx < 0 || nx > 1 || ny < 0 || ny > 1) return false;
        RECT outer, client;
        if (!GetWindowRect(window,out outer) || !GetClientRect(window,out client)) return false;
        POINT screen=new POINT();screen.X=outer.Left+(int)((outer.Right-outer.Left)*nx);screen.Y=outer.Top+(int)((outer.Bottom-outer.Top)*ny);
        POINT point=screen;
        if(!ScreenToClient(window,ref point) || point.X<0 || point.Y<0 || point.X>=client.Right || point.Y>=client.Bottom) return false;
        IntPtr destination=window;
        for(int depth=0;depth<8;depth++) {
            IntPtr child=ChildWindowFromPointEx(destination,point,7);
            if(child==IntPtr.Zero || child==destination)break;
            if(GetAncestor(child,2)!=window)return false;
            destination=child;point=screen;if(!ScreenToClient(destination,ref point))return false;
        }
        return PostMessageV08(destination,0x020A,new IntPtr(unchecked(delta<<16)),PackPointV08(screen.X,screen.Y));
    }
