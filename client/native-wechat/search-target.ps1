function Get-WeChatSearchEdit($window) {
    $element = [Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $element) { throw '未能识别微信搜索框，本轮未输入。' }
    $rect = $element.Current.BoundingRectangle
    $scale = [Math]::Max(.75, [Math]::Min(3, $window.Dpi / 96.0))
    $compact = $window.Width -le (680 * $scale)
    $rightLimit = if ($compact) { 0.96 } else { 0.65 }
    $bottomLimit = [Math]::Min($window.Height * 0.24, 100 * $scale)
    if ($element.Current.ControlType -ne [Windows.Automation.ControlType]::Edit -or -not $element.Current.HasKeyboardFocus -or
        $rect.IsEmpty -or $rect.Width -lt 30 -or $rect.X -lt $window.X -or $rect.Y -lt $window.Y -or
        $rect.Right -gt ($window.X + $window.Width * $rightLimit) -or $rect.Bottom -gt ($window.Y + $bottomLimit) -or
        [YiJianWin32]::GetForegroundWindow() -ne $window.Handle) { throw '微信搜索框位置或焦点无法核对，本轮未输入。' }
    return $element
}
function Get-WeChatVisualSearchEdit($window) {
    if ($window.ClassName -notmatch '^Qt\d+QWindow' -or [YiJianWin32]::GetForegroundWindow() -ne $window.Handle) { return $null }
    $scale = [Math]::Max(.75, [Math]::Min(3, $window.Dpi / 96.0))
    $bitmap = New-Object Drawing.Bitmap $window.Width,$window.Height
    try {
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $dc = $graphics.GetHdc()
            try { $captured = [YiJianWin32]::PrintWindow($window.Handle, $dc, 2) }
            finally { $graphics.ReleaseHdc($dc) }
        } finally { $graphics.Dispose() }
        if (!$captured) { return $null }
        $outline = [YiJianWin32]::FindWeChatSearchOutline($bitmap, $scale)
        if ($outline.IsEmpty) { return $null }
        return "$($outline.X):$($outline.Y):$($outline.Width):$($outline.Height)"
    } finally { $bitmap.Dispose() }
}

function Confirm-WeChatSearchCopy([string]$expected) {
    $prior = [Windows.Forms.Clipboard]::GetDataObject()
    $before = [YiJianWin32]::GetClipboardSequenceNumber()
    $verifiedSequence = $null
    try {
        Press-Key 0x41 $true
        Press-Key 0x43 $true
        $deadline = [DateTime]::UtcNow.AddMilliseconds(170)
        do {
            $sequence = [YiJianWin32]::GetClipboardSequenceNumber()
            if ($sequence -ne $before) {
                try { $copied = [Windows.Forms.Clipboard]::GetText() } catch { $copied = $null }
                if ($null -ne $copied -and [YiJianWin32]::GetClipboardSequenceNumber() -eq $sequence) {
                    if ($copied -cne $expected) { return $false }
                    $verifiedSequence = $sequence
                    return $true
                }
            }
            Start-Sleep -Milliseconds 25
        } while ([DateTime]::UtcNow -lt $deadline)
        return $false
    } finally {
        if ($null -ne $verifiedSequence -and [YiJianWin32]::GetClipboardSequenceNumber() -eq $verifiedSequence) {
            Restore-Clipboard $prior $true
        }
    }
}

function Set-WeChatSearchTarget($window, [string]$text) {
    if ([string]::IsNullOrWhiteSpace($text) -or $text.Length -gt 120) { throw '请使用完整的微信备注或昵称。' }
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    Press-Key 0x46 $true
    $deadline = [DateTime]::UtcNow.AddMilliseconds(380)
    $edit = $null
    $visual = $null
    do {
        try { $edit = Get-WeChatSearchEdit $window } catch {}
        if (!$edit) { $visual = Get-WeChatVisualSearchEdit $window }
        if ($edit -or $visual) { break }
        Start-Sleep -Milliseconds 35
    } while ([DateTime]::UtcNow -lt $deadline)
    if (!$edit -and !$visual) {
        $scale = [Math]::Max(.75, [Math]::Min(3, $window.Dpi / 96.0))
        if ($window.Width -le (680 * $scale) -and $window.ClassName -match '^Qt\d+QWindow') {
            $x = $window.X + [int](150 * $scale)
            $y = $window.Y + [int](58 * $scale)
            Assert-WeChatExposed $window @('Weixin','WeChat') $true
            if ([YiJianWin32]::OwnsInputPoint($window.Handle, $x, $y)) {
                $prior = New-Object YiJianWin32+POINT
                $restore = [YiJianWin32]::GetCursorPos([ref]$prior)
                try {
                    [void][YiJianWin32]::SetCursorPos($x, $y)
                    if ([YiJianWin32]::OwnsInputPoint($window.Handle, $x, $y)) {
                        [YiJianWin32]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
                        [YiJianWin32]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
                        Start-Sleep -Milliseconds 120
                        try { $edit = Get-WeChatSearchEdit $window } catch {}
                        if (!$edit) { $visual = Get-WeChatVisualSearchEdit $window }
                    }
                } finally {
                    if ($restore) { [void][YiJianWin32]::SetCursorPos($prior.X, $prior.Y) }
                }
            }
        }
    }
    if (!$edit -and !$visual) { throw '微信搜索框位置或焦点无法核对，本轮未输入。' }

    Press-Key 0x41 $true
    Paste-TextRestoringClipboard $text
    if ($edit) {
        $current = Get-WeChatSearchEdit $window
        if ([string]::Join(':',$current.GetRuntimeId()) -ne [string]::Join(':',$edit.GetRuntimeId())) { throw '搜索焦点发生变化，本轮未打开会话。' }
        $pattern = $null
        if (!$current.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.Value -cne $text) { throw '微信搜索内容未能核对，本轮未打开会话。' }
        return
    }
    $current = Get-WeChatVisualSearchEdit $window
    if (!$current -or $current -ne $visual -or !(Confirm-WeChatSearchCopy $text)) {
        throw '微信搜索内容未能核对，本轮未打开会话。'
    }
}

function Open-WeChatSearchTarget($window, [string]$text) {
    $window = Focus-TargetWindow $window @('Weixin','WeChat')
    try {
        Set-WeChatSearchTarget $window $text
        Press-Key 0x0D $false
        Start-Sleep -Milliseconds 150
    } catch {
        try { Press-Key 0x1B $false } catch {}
        throw
    }
}
