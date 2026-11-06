$sample = New-Object Windows.Forms.Form
$cover = New-Object Windows.Forms.Form
function Flush-TestWindow {
    [Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 160
    [Windows.Forms.Application]::DoEvents()
}
try {
    $screen = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $sample.Text = 'LumaFlow 窗口可见性测试'
    $sample.StartPosition = 'Manual'
    $sample.ShowInTaskbar = $false
    $sample.TopMost = $true
    $sample.Bounds = [Drawing.Rectangle]::new($screen.Left + 50,$screen.Top + 85,330,180)
    $sample.Show()
    Flush-TestWindow
    $testWindow = @{Handle=$sample.Handle}
    Assert-WeChatExposed $testWindow @('Weixin')
    $cover.StartPosition = 'Manual'
    $cover.ShowInTaskbar = $false
    $cover.TopMost = $true
    $sample.BackColor = [Drawing.Color]::LightGreen
    $cover.BackColor = [Drawing.Color]::Blue
    $cover.Bounds = [Drawing.Rectangle]::new($sample.Left - 10,$sample.Top + 2,$sample.Width + 20,$sample.Height + 25)
    $cover.Show()
    Flush-TestWindow
    Assert-WeChatExposed $testWindow @('Weixin')
    if (-not [YiJianWin32]::FullExposureIssue($sample.Handle)) {throw 'Covered screen fallback must remain blocked'}
    if ([YiJianWin32]::OwnsInputPoint($sample.Handle,$sample.Left+150,$sample.Top+100)) {throw 'Covered input point must remain blocked'}
    $bitmap = New-Object Drawing.Bitmap $sample.Width,$sample.Height
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $hdc = $graphics.GetHdc()
    try { if (-not [YiJianWin32]::PrintWindow($sample.Handle,$hdc,2)) {throw 'Background PrintWindow failed'} }
    finally { $graphics.ReleaseHdc($hdc) }
    $pixel = $bitmap.GetPixel(150,100)
    $graphics.Dispose(); $bitmap.Dispose()
    if ($pixel.ToArgb() -ne [Drawing.Color]::LightGreen.ToArgb()) {throw 'Background capture read the covering window'}
    $cover.Top = $sample.Top - 10
    Flush-TestWindow
    if ([YiJianWin32]::ExposureIssue($sample.Handle) -ne '微信顶部未露出') {throw 'Fully-covered check failed'}
    Assert-WeChatExposed $testWindow @('Weixin') $false $true
    $focused = Focus-TargetWindow $testWindow @('Weixin')
    if ([YiJianWin32]::GetForegroundWindow() -ne $sample.Handle) {throw 'Covered target was not activated before input'}
    Assert-WeChatExposed $focused @('Weixin') $true
    $cover.Hide()
    $sample.WindowState = 'Minimized'
    Flush-TestWindow
    if ([YiJianWin32]::ExposureIssue($sample.Handle) -ne '窗口已隐藏或最小化') {throw 'Minimized check failed'}
    $sample.WindowState = 'Normal'
    $sample.Left = [Windows.Forms.SystemInformation]::VirtualScreen.Right - 45
    Flush-TestWindow
    Assert-WeChatExposed $testWindow @('Weixin')
    $sample.Top = [Windows.Forms.SystemInformation]::VirtualScreen.Top - $sample.Height + 20
    Flush-TestWindow
    if ([YiJianWin32]::ExposureIssue($sample.Handle) -ne '微信顶部未露出') {throw 'Off-screen title must remain blocked'}
    $sample.Left = $screen.Left + 50
    $sample.Top = $screen.Top + 85
    Flush-TestWindow
    Assert-WeChatExposed $testWindow @('Weixin')
    Write-Output 'WINDOW_GUARD_PASS'
} finally {
    $cover.Dispose()
    $sample.Dispose()
}

