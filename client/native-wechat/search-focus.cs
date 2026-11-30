    // WeChat's Qt window sometimes exposes only the top-level window to UIA.
    // Require both edges and both sides of its green search focus outline.
    private static bool IsWeChatFocusGreen(Color pixel) {
        return pixel.G >= 120 && pixel.G >= pixel.R + 55 && pixel.G >= pixel.B + 32;
    }

    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();

    public static Rectangle FindWeChatSearchOutline(Bitmap bitmap, double scale) {
        double rightLimit = bitmap.Width <= 680 * scale ? .96 : .65;
        int left = (int)(52 * scale), right = (int)(bitmap.Width * rightLimit);
        int firstY = (int)(24 * scale), lastY = Math.Min(bitmap.Height, (int)(92 * scale));
        int minWidth = (int)(90 * scale);
        int minHeight = (int)(18 * scale), maxHeight = (int)(38 * scale);
        int tolerance = (int)(10 * scale);
        var edges = new System.Collections.Generic.List<Rectangle>();
        for (int y = firstY; y < lastY; y++) {
            int start = right, end = left, count = 0;
            for (int x = left; x < right; x++) {
                if (!IsWeChatFocusGreen(bitmap.GetPixel(x, y))) continue;
                start = Math.Min(start, x);
                end = x;
                count++;
            }
            if (count < minWidth || count < (end - start + 1) * .9) continue;
            foreach (Rectangle top in edges) {
                int height = y - top.Y;
                if (height < minHeight || height > maxHeight ||
                    Math.Abs(top.Left - start) > tolerance || Math.Abs(top.Right - end - 1) > tolerance) continue;
                int midY = top.Y + height / 2;
                bool leftSide = false, rightSide = false;
                for (int offset = 0; offset <= tolerance; offset++) {
                    int a = start - offset, b = end + offset;
                    leftSide |= a >= 0 && IsWeChatFocusGreen(bitmap.GetPixel(a, midY));
                    rightSide |= b < bitmap.Width && IsWeChatFocusGreen(bitmap.GetPixel(b, midY));
                }
                if (leftSide && rightSide) return Rectangle.FromLTRB(start, top.Y, end + 1, y + 1);
            }
            edges.Add(new Rectangle(start, y, end - start + 1, 1));
        }
        return Rectangle.Empty;
    }

