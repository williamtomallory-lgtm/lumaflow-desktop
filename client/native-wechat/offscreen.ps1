function Read-ManagedWeChatState {
    if (-not $payload.offscreenStatePath -or -not [IO.File]::Exists([string]$payload.offscreenStatePath)) { return $null }
    try { return Get-Content -LiteralPath ([string]$payload.offscreenStatePath) -Raw -Encoding UTF8 | ConvertFrom-Json } catch { throw '微信离屏配置无法读取，请先恢复窗口。' }
}
function Save-ManagedWeChatState($state) {
    $file=[IO.Path]::GetFullPath([string]$payload.offscreenStatePath)
    if (-not [IO.Directory]::Exists([IO.Path]::GetDirectoryName($file))) { throw '窗口状态保存目录不存在。' }
    $temporary=$file+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
    [IO.File]::WriteAllText($temporary,($state | ConvertTo-Json -Depth 6 -Compress),(New-Object Text.UTF8Encoding($false)))
    if ([IO.File]::Exists($file)) { [IO.File]::Replace($temporary,$file,$file+'.backup') } else { [IO.File]::Move($temporary,$file) }
}
function Test-ManagedWeChatIdentity($window,$state) {
    if ($null -eq $window -or $null -eq $state -or [string]$window.Handle -ne [string]$state.handle -or $window.ProcessId -ne $state.processId -or -not (Test-TargetWindow $window @('Weixin','WeChat'))) { return $false }
    try { return [string](Get-Process -Id $window.ProcessId -ErrorAction Stop).StartTime.ToUniversalTime().Ticks -eq [string]$state.processStartedAt } catch { return $false }
}
function Test-ManagedWeChatOffscreen($window) {
    $state=Read-ManagedWeChatState
    if (-not $state.enabled -or -not (Test-ManagedWeChatIdentity $window $state) -or $window.Minimized -or -not $window.Visible) { return $false }
    return [Math]::Abs($window.X-$state.hidden.x) -le 3 -and [Math]::Abs($window.Y-$state.hidden.y) -le 3 -and [Math]::Abs($window.Width-$state.hidden.width) -le 3 -and [Math]::Abs($window.Height-$state.hidden.height) -le 3
}
function Get-ManagedWeChatStatus {
    $state=Read-ManagedWeChatState
    if ($null -eq $state) { return [ordered]@{ok=$true;hidden=$false;recoverable=$false} }
    $window=Get-WindowInfo ([IntPtr]::new([long]$state.handle))
    $same=Test-ManagedWeChatIdentity $window $state
    return [ordered]@{ok=$true;hidden=($same -and (Test-ManagedWeChatOffscreen $window));recoverable=($same -and $state.enabled);stale=(-not $same);original=$state.original}
}
function Restore-ManagedWeChat {
    $state=Read-ManagedWeChatState
    if ($null -eq $state -or -not $state.enabled) { return Get-ManagedWeChatStatus }
    $window=Get-WindowInfo ([IntPtr]::new([long]$state.handle))
    if (-not (Test-ManagedWeChatIdentity $window $state)) { return [ordered]@{ok=$true;hidden=$false;recoverable=$false;stale=$true} }
    $r=$state.original
    $bounds=[Drawing.Rectangle]::new([int]$r.x,[int]$r.y,[int]$r.width,[int]$r.height)
    $onscreen=@([Windows.Forms.Screen]::AllScreens | Where-Object { $_.WorkingArea.IntersectsWith($bounds) }).Count -gt 0
    $x=[int]$r.x;$y=[int]$r.y
    if (-not $onscreen) { $screen=[Windows.Forms.Screen]::PrimaryScreen.WorkingArea;$x=$screen.Left+30;$y=$screen.Top+30 }
    [void][YiJianWin32]::ShowWindowAsync($window.Handle,9)
    if (-not [YiJianWin32]::SetWindowPos($window.Handle,[IntPtr]::Zero,$x,$y,[int]$r.width,[int]$r.height,0x0054)) { throw '微信位置恢复失败，请重试。' }
    $state.enabled=$false;Save-ManagedWeChatState $state
    return [ordered]@{ok=$true;hidden=$false;recoverable=$false;restored=$true}
}
function Hide-ManagedWeChat($window) {
    if (Test-ManagedWeChatOffscreen $window) { return Get-ManagedWeChatStatus }
    $saved=Read-ManagedWeChatState
    if ($saved.enabled -and (Test-ManagedWeChatIdentity $window $saved)) { throw '微信位置已由外部改变，请先恢复再隐藏。' }
    $wasMinimized=$window.Minimized
    if ($wasMinimized) { [void][YiJianWin32]::ShowWindowAsync($window.Handle,9);Start-Sleep -Milliseconds 250;$window=Get-WindowInfo $window.Handle }
    if ($window.Width -lt 360 -or $window.Height -lt 480) { throw '请打开完整的微信主窗口后再隐藏。' }
    $screen=[Windows.Forms.SystemInformation]::VirtualScreen
    $hidden=@{x=$screen.Left-$window.Width-128;y=$screen.Top-$window.Height-128;width=$window.Width;height=$window.Height}
    $state=@{enabled=$true;handle=[string]$window.Handle;processId=$window.ProcessId;processStartedAt=[string](Get-Process -Id $window.ProcessId).StartTime.ToUniversalTime().Ticks;original=@{x=$window.X;y=$window.Y;width=$window.Width;height=$window.Height;wasMinimized=$wasMinimized};hidden=$hidden;createdAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
    Save-ManagedWeChatState $state
    if (-not [YiJianWin32]::SetWindowPos($window.Handle,[IntPtr]::Zero,$hidden.x,$hidden.y,$hidden.width,$hidden.height,0x0054)) { $state.enabled=$false;Save-ManagedWeChatState $state;throw '微信离屏移动失败，窗口保持原状。' }
    Start-Sleep -Milliseconds 180
    if (-not (Test-ManagedWeChatOffscreen (Get-WindowInfo $window.Handle))) { $null=Restore-ManagedWeChat;throw '微信未保持预期位置或尺寸，已恢复。' }
    return [ordered]@{ok=$true;hidden=$true;recoverable=$true;original=$state.original}
}
