param([ValidateSet('wechat','wecom','qq','whatsapp')][string]$Platform = 'wechat')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class LumaFlowPresence {
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr handle);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr handle,StringBuilder name,int size);
}
'@
$processNames = switch ($Platform) { 'wechat' { @('Weixin','WeChat') } 'wecom' { @('WXWork','WeCom','WeWork') } 'qq' { @('QQ') } 'whatsapp' { @('WhatsApp') } }
$candidates = @(Get-Process -Name $processNames -ErrorAction SilentlyContinue)
$window = $candidates | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
$status = if (-not $candidates.Count) { 'not-open' } elseif (-not $window) { 'process-only' } else {
  $class = New-Object Text.StringBuilder 256
  [void][LumaFlowPresence]::GetClassName($window.MainWindowHandle,$class,256)
  if ($class.ToString() -match 'Login|QRLogin|ScanCode') { 'login-required' }
  elseif ([LumaFlowPresence]::IsIconic($window.MainWindowHandle)) { 'minimized' }
  elseif ([LumaFlowPresence]::IsWindowVisible($window.MainWindowHandle)) { 'window-open' }
  else { 'process-only' }
}
[pscustomobject]@{ status=$status; source='local-window-probe'; checkedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } | ConvertTo-Json -Compress
