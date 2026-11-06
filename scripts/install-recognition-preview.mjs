import fs from 'node:fs/promises';
import path from 'node:path';
const patch=(source,before,after)=>{
  if(!source.includes(before)&&source.includes(after))return source;
  if(source.split(before).length!==2)throw Error('Recognition preview patch changed: '+before.slice(0,90));
  return source.replace(before,()=>after);
};
export async function installRecognitionPreview(directory){
  const driverPath=path.join(directory,'windows-driver.cjs');
  let driver=await fs.readFile(driverPath,'utf8');
  driver=patch(driver,"const result = await this.invoke({ action: 'capture' })","const result = await this.invoke({ action: 'capture', previewOnly: this.platform === 'wechat' && process.env.LUMAFLOW_RECOGNITION_PROBE === '1' })");
  await fs.writeFile(driverPath,driver);
  const psPath=path.join(directory,'powershell-source.cjs');
  let ps=await fs.readFile(psPath,'utf8');
  if(!ps.includes('public static bool RecognitionWheel('))ps=patch(ps,'    public delegate bool EnumWindowsProc',(await fs.readFile(new URL('../client/native-wechat/recognition-preview.cs',import.meta.url),'utf8'))+'\n    public delegate bool EnumWindowsProc');
  ps=patch(ps,"    'capture' {\n        Assert-WeChatExposed $window $names",`    'capture' {
        $recognitionPreview = (Get-PlatformLabel $names) -eq '微信' -and $payload.previewOnly -eq $true
        if (-not $recognitionPreview) { Assert-WeChatExposed $window $names }`);
  ps=patch(ps,'        if (-not $printed) {',`        if (-not $printed) {
            if ($recognitionPreview) {
                $graphics.Dispose(); $bitmap.Dispose()
                throw '微信窗口画面暂不可读，上次列表已保留。请恢复微信后重试。'
            }`);
  ps=patch(ps,"    'wechat-scroll-list' {\n        if ((Get-PlatformLabel $names) -ne '微信') { throw '该操作只用于微信。' }",`    'wechat-scroll-list' {
        if ((Get-PlatformLabel $names) -ne '微信') { throw '该操作只用于微信。' }
        if ($payload.previewOnly -eq $true) {
            $delta=if([string]$payload.direction -eq 'up'){360}else{-360}
            if(-not [YiJianWin32]::RecognitionWheel($window.Handle,[double]$payload.normalizedX,[double]$payload.normalizedY,$delta)) { throw '微信列表暂不可滚动，上次列表已保留。' }
            Start-Sleep -Milliseconds 200
            [ordered]@{ok=$true;previewOnly=$true} | ConvertTo-Json -Compress
            return
        }`);
  await fs.writeFile(psPath,ps);
}
