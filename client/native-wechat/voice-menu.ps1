    'wechat-voice-transcribe' {
        if ((Get-PlatformLabel $names) -ne '微信' -or [string]$window.Handle -ne [string]$payload.expectedHandle) { throw '微信窗口已变化。' }
        Assert-WeChatExposed $window $names $true
        $x=[int]($window.X+$window.Width*$payload.normalizedX)
        $y=[int]($window.Y+$window.Height*$payload.normalizedY)
        if (-not [YiJianWin32]::OwnsInputPoint($window.Handle,$x,$y)) {throw '语音气泡被遮挡。'}
        [uint32]$ownerId=0
        [void][YiJianWin32]::GetWindowThreadProcessId($window.Handle,[ref]$ownerId)
        $before=@([YiJianWin32]::SnapshotWindows() | Where-Object {$_.ProcessId -eq $ownerId -and [YiJianWin32]::IsWindowVisible($_.Handle)} | ForEach-Object {$_.Handle})
        $cursor=New-Object YiJianWin32+POINT
        $hadCursor=[YiJianWin32]::GetCursorPos([ref]$cursor)
        $chosen=$false
        try {
            [void][YiJianWin32]::SetCursorPos($x,$y)
            [YiJianWin32]::mouse_event(8,0,0,0,[UIntPtr]::Zero)
            [YiJianWin32]::mouse_event(16,0,0,0,[UIntPtr]::Zero)
            Start-Sleep -Milliseconds 230
            foreach($menu in [YiJianWin32]::SnapshotWindows()) {
                if($menu.ProcessId -ne $ownerId -or $menu.Handle -in $before -or -not [YiJianWin32]::IsWindowVisible($menu.Handle)){continue}
                $rect=New-Object YiJianWin32+RECT
                if(-not [YiJianWin32]::GetWindowRect($menu.Handle,[ref]$rect)){continue}
                $mw=$rect.Right-$rect.Left;$mh=$rect.Bottom-$rect.Top
                if($mw -lt 50 -or $mw -gt 650 -or $mh -lt 35 -or $mh -gt 1200 -or $x -lt $rect.Left-50 -or $x -gt $rect.Right+50 -or $y -lt $rect.Top-50 -or $y -gt $rect.Bottom+50){continue}
                $bitmap=New-Object Drawing.Bitmap($mw,$mh)
                $graphics=[Drawing.Graphics]::FromImage($bitmap)
                $bytes=New-Object IO.MemoryStream
                try {
                    $graphics.CopyFromScreen($rect.Left,$rect.Top,0,0,$bitmap.Size)
                    $bitmap.Save($bytes,[Drawing.Imaging.ImageFormat]::Png)
                    $data=Test-NumericUnreadOCR ([Convert]::ToBase64String($bytes.ToArray())) -includeLayout
                } finally {$bytes.Dispose();$graphics.Dispose();$bitmap.Dispose()}
                $items=@($data.Lines | Where-Object {($_.text -replace '\s','') -match '^(转文字|转换为文字|轉文字|轉換為文字|Transcribe|ConverttoText)([（(].*?[)）])?$'})
                if($items.Count -ne 1 -or -not $items[0].words.Count){continue}
                $first=$items[0].words[0];$mx=$rect.Left+[int]($first.x+$first.width/2);$my=$rect.Top+[int]($first.y+$first.height/2)
                if(-not [YiJianWin32]::OwnsInputPoint($menu.Handle,$mx,$my)){continue}
                [void][YiJianWin32]::SetCursorPos($mx,$my)
                [YiJianWin32]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
                [YiJianWin32]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
                $chosen=$true
                break
            }
            if(-not $chosen){
                Add-Type -AssemblyName UIAutomationClient
                Add-Type -AssemblyName UIAutomationTypes
                $tree=[System.Windows.Automation.AutomationElement]::FromHandle($window.Handle)
                $condition=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::MenuItem)
                $items=@($tree.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition) | Where-Object { -not $_.Current.IsOffscreen -and $_.Current.IsEnabled -and $_.Current.ProcessId -eq $ownerId -and ($_.Current.Name -replace '\s','') -match '^(转文字|转换为文字|轉文字|轉換為文字|Transcribe|ConverttoText)$'})
                if($items.Count -eq 1) {
                    $bounds=$items[0].Current.BoundingRectangle
                    if([Math]::Abs($bounds.X-$x) -lt 500 -and [Math]::Abs($bounds.Y-$y) -lt 600){
                        $pattern=$null
                        if($items[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke();$chosen=$true}
                    }
                }
            }
        } finally {
            if(-not $chosen){
                [uint32]$activePid=0
                [void][YiJianWin32]::GetWindowThreadProcessId([YiJianWin32]::GetForegroundWindow(),[ref]$activePid)
                if($activePid -eq $ownerId){[Windows.Forms.SendKeys]::SendWait('{ESC}')}
            }
            if($hadCursor){[void][YiJianWin32]::SetCursorPos($cursor.X,$cursor.Y)}
        }
        [ordered]@{ok=$true;chosen=$chosen}|ConvertTo-Json -Compress
    }
