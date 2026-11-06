$sample=New-Object Windows.Forms.Form
$button=New-Object Windows.Forms.Button
$clicked=$false
function Pump-Offscreen { [Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 150;[Windows.Forms.Application]::DoEvents() }
try {
    $sample.Text='LumaFlow V0.8 offscreen fixture';$sample.StartPosition='Manual';$sample.ShowInTaskbar=$false;$sample.Bounds=[Drawing.Rectangle]::new(80,90,620,610);$sample.BackColor=[Drawing.Color]::LightGreen
    $button.Text='Fixture only';$button.Bounds=[Drawing.Rectangle]::new(60,100,180,55);$button.Add_Click({$script:clicked=$true});$sample.Controls.Add($button);$sample.Show();Pump-Offscreen
    $script:fixtureHandle=$sample.Handle
    function Test-TargetWindow($window,$names){return $window.Handle -eq $script:fixtureHandle}
    $payload=[pscustomobject]@{offscreenStatePath=$env:LUMAFLOW_OFFSCREEN_FIXTURE_STATE}
    $window=Get-WindowInfo $sample.Handle;$original=@{x=$window.X;y=$window.Y;width=$window.Width;height=$window.Height}
    $screenPoint=$button.PointToScreen([Drawing.Point]::new(50,25));$nx=($screenPoint.X-$window.X)/$window.Width;$ny=($screenPoint.Y-$window.Y)/$window.Height
    $result=Hide-ManagedWeChat $window;Pump-Offscreen
    if(-not $result.hidden){throw 'Fixture did not hide'}
    $window=Get-WindowInfo $sample.Handle
    if(-not (Test-ManagedWeChatOffscreen $window)){throw 'Managed identity was not recognized'}
    Assert-WeChatExposed $window @('Weixin')
    if(-not [YiJianWin32]::ManagedClientClickV08($sample.Handle,$nx,$ny)){throw 'Managed fixture click failed'};Pump-Offscreen
    if(-not $script:clicked){throw 'Posted click did not reach the owned fixture button'}
    $saved=Read-ManagedWeChatState;$saved.processId+=1;Save-ManagedWeChatState $saved
    if(Test-ManagedWeChatOffscreen $window){throw 'Changed process identity was accepted'}
    try{Assert-WeChatExposed $window @('Weixin');throw 'Unmanaged offscreen window was accepted'}catch{if($_.Exception.Message -notmatch '顶部'){throw}}
    $saved.processId-=1;Save-ManagedWeChatState $saved
    $restored=Restore-ManagedWeChat;Pump-Offscreen;$window=Get-WindowInfo $sample.Handle
    if($restored.hidden -or [Math]::Abs($window.X-$original.x) -gt 2 -or [Math]::Abs($window.Y-$original.y) -gt 2 -or $window.Width -ne $original.width -or $window.Height -ne $original.height){throw 'Original bounds were not restored'}
    Write-Output 'OFFSCREEN_FIXTURE_PASS'
}finally{try{$null=Restore-ManagedWeChat}catch{};$sample.Dispose()}
