function Get-WeChatSearchEdit($window) {
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $element = [Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $element) { throw '未能识别微信搜索框，本轮未输入。' }
    $rect = $element.Current.BoundingRectangle
    if ($element.Current.ControlType -ne [Windows.Automation.ControlType]::Edit -or -not $element.Current.HasKeyboardFocus -or
        $rect.IsEmpty -or $rect.Width -lt 30 -or $rect.X -lt $window.X -or $rect.Y -lt $window.Y -or
        $rect.Right -gt ($window.X + $window.Width * 0.65) -or $rect.Bottom -gt ($window.Y + $window.Height * 0.24) -or
        [YiJianWin32]::GetForegroundWindow() -ne $window.Handle) { throw '微信搜索框位置或焦点无法核对，本轮未输入。' }
    return $element
}
function Open-WeChatSearchTarget($window, [string]$text) {
    if ([string]::IsNullOrWhiteSpace($text) -or $text.Length -gt 120) { throw '请使用完整的微信备注或昵称。' }
    $window = Focus-TargetWindow $window @('Weixin','WeChat')
    try {
        Press-Key 0x46 $true
        Start-Sleep -Milliseconds 180
        $edit = Get-WeChatSearchEdit $window
        $identity = [string]::Join(':',$edit.GetRuntimeId())
        Press-Key 0x41 $true
        Paste-TextRestoringClipboard $text
        Start-Sleep -Milliseconds 180
        $current = Get-WeChatSearchEdit $window
        if ([string]::Join(':',$current.GetRuntimeId()) -ne $identity) { throw '搜索焦点发生变化，本轮未打开会话。' }
        $pattern = $null
        if (-not $current.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.Value -cne $text) { throw '微信搜索内容未能核对，本轮未打开会话。' }
        Press-Key 0x0D $false
        Start-Sleep -Milliseconds 250
    } catch {
        try { Press-Key 0x1B $false } catch {}
        throw
    }
}
