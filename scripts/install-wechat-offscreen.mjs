import fs from 'node:fs/promises';
import path from 'node:path';
const patch=(source,before,after)=>{if(source.split(before).length!==2)throw Error('Offscreen patch changed: '+before.slice(0,80));return source.replace(before,()=>after);};
export async function installWechatOffscreen(directory){
  const psFile=path.join(directory,'powershell-source.cjs');let ps=await fs.readFile(psFile,'utf8');
  ps=patch(ps,'$fullCandidates = @($candidates | Where-Object { $_.Width', '$fullCandidates = @($candidates | Where-Object { $_.Visible -and $_.Width');
  ps=patch(ps,'    if ($fullCandidates.Count) { $candidates = $fullCandidates }',`    if ($fullCandidates.Count) { $candidates = $fullCandidates }
    else { $visibleCandidates=@($candidates | Where-Object { $_.Visible -and $_.ClassName -notmatch 'Tray|Shadow|SystemMessage' });if($visibleCandidates.Count){$candidates=$visibleCandidates} }
    if ($platformLabel -eq '微信' -and $fullCandidates.Count -gt 1) {
        # A second account often has the same title, class and size. Preserve
        # the deliberately hidden account, or prefer a window actually exposed.
        $managed = @($fullCandidates | Where-Object { Test-ManagedWeChatOffscreen $_ })
        if ($managed.Count -eq 1) {
            $candidates = $managed
        } else {
            $exposed = @($fullCandidates | Where-Object { -not [YiJianWin32]::ExposureIssue($_.Handle) })
            if ($exposed.Count) { $candidates = $exposed }
        }
    }`);
  ps=patch(ps,'    $minimumWidth = Get-MinimumWindowWidth $names',`    if ([string]$payload.action -eq 'wechat-window-hide' -and $best[0].Minimized) {
        [void][YiJianWin32]::ShowWindowAsync($best[0].Handle,9);Start-Sleep -Milliseconds 250
        $best=@(Get-WindowInfo $best[0].Handle)
    }
    $minimumWidth = Get-MinimumWindowWidth $names`);
  ps=patch(ps,'    public delegate bool EnumWindowsProc',(await fs.readFile(new URL('../client/native-wechat/offscreen.cs',import.meta.url),'utf8'))+'\n    public delegate bool EnumWindowsProc');
  ps=patch(ps,'function Assert-WeChatExposed(',(await fs.readFile(new URL('../client/native-wechat/offscreen.ps1',import.meta.url),'utf8'))+'\nfunction Assert-WeChatExposed(');
  ps=patch(ps,'    if ($reason) { throw "微信窗口不可用于托管', '    if ($reason -eq \'微信顶部未露出\' -and (Test-ManagedWeChatOffscreen $window)) { $reason=\'\' }\n    if ($reason) { throw "微信窗口不可用于托管');
  ps=patch(ps,"    Write-StartupStage 'window_lookup_begin'",`    if ([string]$payload.action -eq 'wechat-window-status') { Get-ManagedWeChatStatus | ConvertTo-Json -Depth 6 -Compress; return }
    if ([string]$payload.action -eq 'wechat-window-restore') { Restore-ManagedWeChat | ConvertTo-Json -Depth 6 -Compress; return }
    Write-StartupStage 'window_lookup_begin'`);
  ps=patch(ps,"    'activate' {",`    'wechat-window-hide' {
        if ((Get-PlatformLabel $names) -ne '微信') { throw '只支持微信窗口。' }
        Hide-ManagedWeChat $window | ConvertTo-Json -Depth 6 -Compress
    }
    'activate' {`);
  ps=patch(ps,'        $targetX = [int]($window.X + $normalizedX * $window.Width)',`        if ((Get-PlatformLabel $names) -eq '微信' -and (Test-ManagedWeChatOffscreen $window)) {
            Assert-WeChatExposed $window $names $true
            if (-not [YiJianWin32]::ManagedClientClickV08($window.Handle,$normalizedX,$normalizedY)) { throw '微信离屏点击未被接受，本轮停止。' }
            Start-Sleep -Milliseconds 150
            [ordered]@{ok=$true;offscreen=$true} | ConvertTo-Json -Compress
            return
        }
        $targetX = [int]($window.X + $normalizedX * $window.Width)`);
  ps=patch(ps,'        if (-not [YiJianWin32]::OwnsInputPoint($window.Handle,$x,$y))',`        if (Test-ManagedWeChatOffscreen $window) {
            $delta=if([string]$payload.direction -eq 'up'){360}else{-360}
            if(-not [YiJianWin32]::ManagedWheelV08($window.Handle,$x,$y,$delta)){throw '微信离屏滚动未被接受。'}
            Start-Sleep -Milliseconds 200
            [ordered]@{ok=$true;offscreen=$true} | ConvertTo-Json -Compress
            return
        }
        if (-not [YiJianWin32]::OwnsInputPoint($window.Handle,$x,$y))`);
  await fs.writeFile(psFile,ps);
  const driverFile=path.join(directory,'windows-driver.cjs');let driver=await fs.readFile(driverFile,'utf8');
  driver=patch(driver,'      processNames: this.processNames,',"      processNames: this.processNames,\n      offscreenStatePath: process.env.LUMAFLOW_WECHAT_OFFSCREEN_STATE || path.resolve(__dirname,'../../../../data/wechat-window-state.json'),");
  await fs.writeFile(driverFile,driver);
}
