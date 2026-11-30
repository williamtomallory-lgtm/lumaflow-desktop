import fs from 'node:fs/promises';
import path from 'node:path';
import {installWechatOffscreen} from './install-wechat-offscreen.mjs';
import {installRecognitionPreview} from './install-recognition-preview.mjs';
import {installLayaNavigation} from './install-laya-navigation.mjs';
const patch=(source,before,after)=>{if(!source.includes(before)&&source.includes(after))return source;if(source.split(before).length!==2)throw Error('Recognition patch changed: '+before.slice(0,90));return source.replace(before,()=>after);};
export async function installWechatRecognition(directory){
  for(const file of ['recognition-config.cjs','unread-router.cjs','contacts-ocr.cjs','wechat-header.cjs'])await fs.copyFile(new URL('../client/native-wechat/'+file,import.meta.url),path.join(directory,file));
  const file=name=>path.join(directory,name);
  let runtime=await fs.readFile(file('runtime-engine.cjs'),'utf8');
  if(!runtime.includes("require('./unread-router.cjs')")){
    runtime=patch(runtime,"'use strict'\n","'use strict'\nconst { selectEligibleUnread } = require('./unread-router.cjs')\n");
    const start=runtime.indexOf('  async selectOneUnread('),end=runtime.indexOf('  async selectOneQqUnread(',start);
    if(start<0||end<start)throw Error('Unread selection boundary changed');
    runtime=runtime.slice(0,start)+`  async selectOneUnread(beforeFrame, revision) {
    if (this.driver.platform === 'qq') return this.selectOneQqUnread(beforeFrame, revision)
    if (this.driver.platform === 'wecom') return this.selectOneWecomUnread(beforeFrame, revision)
    if (this.driver.platform === 'wechat') return selectEligibleUnread(this, beforeFrame, revision)
    return null
  }

`+runtime.slice(end);
    runtime=patch(runtime,'    this.driver.resetTarget?.()\n    this.noComposerSince', '    this.visual.reloadRecognition?.()\n    this.wechatNavigationCache = null\n    this.driver.resetTarget?.()\n    this.noComposerSince');
  }
  let agent=await fs.readFile(file('agent-client.cjs'),'utf8');
  agent=agent.replace('本账号回应后，对方紧接着延续同一段直接对话也可 reply；其他群消息 no_reply。','本账号回应后的新消息仍须明确 @ 本账号；其他群消息 no_reply。');
  if(!agent.includes('  navigationCandidates(png,')){
    agent=patch(agent,'  observe(png) {',"  navigationCandidates(png, options = {}) { return this.decide(png, '', { ...options, navigationOnly: true }) }\n  observe(png) {");
    agent=patch(agent,"...(options.observationOnly ? { observation_only: true } : {})", "...(options.observationOnly ? { observation_only: true } : {}), ...(options.navigationOnly ? { navigation_only: true } : {})");
    agent=patch(agent,'      if (options.observationOnly) {',`      if (options.navigationOnly) {
        if (!Array.isArray(envelope.local_navigation?.candidates)) throw new Error('未能识别可接待会话，本轮保持原会话。')
        return envelope.local_navigation
      }
      if (options.observationOnly) {`);
  }
  let visual=await fs.readFile(file('visual-state.cjs'),'utf8');
  if(!visual.includes("require('./recognition-config.cjs')")){
    visual=patch(visual,"'use strict'\n","'use strict'\nconst { loadRecognition, applyRegions } = require('./recognition-config.cjs')\n");
    visual=patch(visual,'    this.platform = platform\n',"    this.platform = platform\n    this.recognition = platform === 'wechat' && process.env.LUMAFLOW_RECOGNITION_PROBE !== '1' ? loadRecognition() : null\n");
    visual=patch(visual,'  detectedLayout(image) {',`  reloadRecognition() { this.recognition = this.platform === 'wechat' ? loadRecognition() : null }

  detectedLayout(image) {
    const detected = this.automaticLayout(image)
    if (this.platform === 'wechat') detected.layout = applyRegions(detected.layout, image, this.recognition)
    return detected
  }

  automaticLayout(image) {`);
  }
  if (!visual.includes('const compactWechatSidebar =')) {
    visual = patch(visual, '    const layout = {', `    const sidebarWidth = Math.max(minimumListWidth, chatLeft - navigationRight)
    const compactWechatSidebar = this.platform === 'wechat' && !hasWechatComposerSignature(image, composer)
      ? Math.min(1 - navigationRight, 192 * (image.dpiScale || 1) / image.width)
      : 0
    const layout = {`)
    visual = patch(visual, 'width: Math.max(minimumListWidth, chatLeft - navigationRight),',
      'width: Math.max(sidebarWidth, compactWechatSidebar),')
  }
  let driver=await fs.readFile(file('windows-driver.cjs'),'utf8');
  if(!driver.includes('  openWechatTarget(text) {')){
    driver=patch(driver,"'use strict'\n","'use strict'\nconst { loadRecognition, assertBinding } = require('./recognition-config.cjs')\n");
    driver=patch(driver,'  resetTarget() {\n    this.lastHandle = null',"  resetTarget() {\n    this.lastHandle = this.platform === 'wechat' && process.env.LUMAFLOW_RECOGNITION_PROBE !== '1' ? loadRecognition()?.window?.handle || null : null");
    driver=patch(driver,'    validateCapture(image, this.platform)',"    validateCapture(image, this.platform)\n    if (this.platform === 'wechat' && process.env.LUMAFLOW_RECOGNITION_PROBE !== '1') assertBinding(result, loadRecognition())");
    driver=patch(driver,'  async recognizeUnreadCount(png, region) {',`  openWechatTarget(text) { return this.mutate({ action: 'wechat-search-open', text }) }

  async recognizeContactRows(frame, region) {
    const crop=textOCRCrop(frame.png,region)
    if(!crop)return []
    try { const ocr=await this.invoke({action:'ocr-text',imageBase64:crop.toString('base64')});return require('./contacts-ocr.cjs').rowsFromOCR(PNG.sync.read(crop),ocr.lines) } catch { return [] }
  }

  async recognizeChatTitle(frame, region) {
    const scale = frame.image.dpiScale || 1
    region ||= { x: .4, y: 34*scale/frame.image.height, width: .55, height: 42*scale/frame.image.height }
    const crop = textOCRCrop(frame.png, region)
    if (!crop) return ''
    try { return String((await this.invoke({action:'ocr-text',imageBase64:crop.toString('base64')}))?.text || '').trim() } catch { return '' }
  }


  async recognizeUnreadCount(png, region) {`);
  }
  if (!driver.includes('  async recognizeUnreadTitle(')) {
    driver = patch(driver, '  async recognizeChatTitle(frame, region) {', String.raw`  async recognizeUnreadTitle(frame, region, badge) {
    const { width, height, dpiScale = 1 } = frame.image
    const left = Math.round(badge.normalizedX * width + 8 * dpiScale)
    const top = Math.round(badge.normalizedY * height)
    const titleWidth = Math.min(Math.round((region.x + region.width) * width) - left, Math.round(104 * dpiScale))
    const titleHeight = Math.min(height - top, Math.round(24 * dpiScale))
    if (left < 0 || top < 0 || titleWidth < 8 || titleHeight < 8) return ''
    const crop = new PNG({ width: titleWidth, height: titleHeight })
    PNG.bitblt(frame.image, crop, left, top, titleWidth, titleHeight, 0, 0)
    const enlarged = new PNG({ width: titleWidth * 2, height: titleHeight * 2 })
    enlarged.data = require('./vision-image.cjs').resizeRGBA(
      crop.data, titleWidth, titleHeight, enlarged.width, enlarged.height
    )
    try {
      const ocr = await this.invoke({ action: 'ocr-text', imageBase64: PNG.sync.write(enlarged).toString('base64') })
      if (ocr.lines?.length !== 1) return ''
      const line = ocr.lines[0]
      if (!line.words?.length || line.words.some(word => word.x + word.width > enlarged.width - 16)) return ''
      return String(line.text || '').replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu, '').trim()
    } catch { return '' }
  }

  async recognizeChatTitle(frame, region) {`)
  }
  if (!driver.includes("hasTrailingEllipsis(enlarged")) {
    const guard = "      if (!line.words?.length || line.words.some(word => word.x + word.width > enlarged.width - 16)) return ''"
    driver = patch(driver, guard, guard + "\n      if (require('./contacts-ocr.cjs').hasTrailingEllipsis(enlarged, line.words.at(-1))) return ''")
  }
  if(!driver.includes('function textOCRCrop('))driver+=`
function textOCRCrop(png,region) {
  if(!region||!['x','y','width','height'].every(k=>Number.isFinite(region[k])))return null
  const image=PNG.sync.read(png),x=Math.max(0,Math.floor(region.x*image.width)),y=Math.max(0,Math.floor(region.y*image.height)),width=Math.min(image.width-x,Math.ceil(region.width*image.width)),height=Math.min(image.height-y,Math.ceil(region.height*image.height))
  if(width<8||height<8||width>4000||height>4000)return null
  const crop=new PNG({width,height});PNG.bitblt(image,crop,x,y,width,height,0,0);return PNG.sync.write(crop)
}
`;
  let ps=await fs.readFile(file('powershell-source.cjs'),'utf8');
  if(!ps.includes("'ocr-text' {")){
    ps=ps.replaceAll('Windows.Storage.Streams.IRandomAccessStreamWithContentType','Windows.Storage.Streams.IRandomAccessStream');
    ps=patch(ps,"        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()",`        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if ($includeLayout) {
            $chinese = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object { $_.LanguageTag -like 'zh-Hans*' } | Select-Object -First 1)
            if ($chinese.Count) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($chinese[0]) }
        }`);
    ps=patch(ps,'function Test-NumericUnreadOCR([string]$imageBase64) {','function Test-NumericUnreadOCR([string]$imageBase64, [switch]$includeLayout) {');
    ps=patch(ps,"        $text = ([string]$result.Text -replace '\\s+', '').Trim()",`        if ($includeLayout) {
            $lines = @($result.Lines | ForEach-Object {
                [ordered]@{text=[string]$_.Text;words=@($_.Words | ForEach-Object {
                    $r=$_.BoundingRect
                    [ordered]@{text=[string]$_.Text;x=[double]$r.X;y=[double]$r.Y;width=[double]$r.Width;height=[double]$r.Height}
                })}
            })
            return [pscustomobject]@{Text=([string]$result.Text).Substring(0,[Math]::Min(4000,([string]$result.Text).Length));Lines=$lines}
        }
        $text = ([string]$result.Text -replace '\\s+', '').Trim()`);
    ps=patch(ps,"    'ocr-unread' {",`    'ocr-text' {
        $ocr = Test-NumericUnreadOCR ([string]$payload.imageBase64) -includeLayout
        [ordered]@{ok=$true;text=[string]$ocr.Text;lines=@($ocr.Lines)} | ConvertTo-Json -Depth 8 -Compress
    }
    'ocr-unread' {`);
  }
  if(!ps.includes('function Open-WeChatSearchTarget(')){
    ps=patch(ps,'function Key-Down([byte]$key)',(await fs.readFile(new URL('../client/native-wechat/search-target.ps1',import.meta.url),'utf8'))+'\nfunction Key-Down([byte]$key)');
    ps=patch(ps,"    'qq-search-open' {",`    'wechat-search-open' {
        if ((Get-PlatformLabel $names) -ne '微信') { throw '该操作只用于微信。' }
        Open-WeChatSearchTarget $window ([string]$payload.text)
        [ordered]@{ok=$true} | ConvertTo-Json -Compress
    }
    'wechat-scroll-list' {
        if ((Get-PlatformLabel $names) -ne '微信') { throw '该操作只用于微信。' }
        $window = Focus-TargetWindow $window $names
        $x = $window.X + [int]($window.Width * [double]$payload.normalizedX)
        $y = $window.Y + [int]($window.Height * [double]$payload.normalizedY)
        if (-not [YiJianWin32]::OwnsInputPoint($window.Handle,$x,$y)) { throw '联系人列表被遮挡，未滚动。' }
        $oldPoint = New-Object YiJianWin32+POINT
        $hadCursor = [YiJianWin32]::GetCursorPos([ref]$oldPoint)
        try {
            [void][YiJianWin32]::SetCursorPos($x,$y)
            $delta = if ([string]$payload.direction -eq 'up') { 360 } else { -360 }
            $unsigned = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$delta),0)
            [YiJianWin32]::mouse_event(0x0800,0,0,$unsigned,[UIntPtr]::Zero)
            Start-Sleep -Milliseconds 200
        } finally { if ($hadCursor) { [void][YiJianWin32]::SetCursorPos($oldPoint.X,$oldPoint.Y) } }
        [ordered]@{ok=$true} | ConvertTo-Json -Compress
    }
    'qq-search-open' {`);
    ps=patch(ps,"    Write-StartupStage 'window_sort_begin' @{ code=$candidates.Count }", "    $fullCandidates = @($candidates | Where-Object { $_.Width -ge (Get-MinimumWindowWidth $names) -and $_.Height -ge 480 -and -not $_.Minimized })\n    if ($fullCandidates.Count) { $candidates = $fullCandidates }\n    Write-StartupStage 'window_sort_begin' @{ code=$candidates.Count }");
  }
  let fingerprint=await fs.readFile(file('conversation-fingerprint.cjs'),'utf8');
  if(!fingerprint.includes('const customHeader =')){
    fingerprint=patch(fingerprint,'  const left = Math.round(layout.chat.x * image.width)', '  const customHeader = platform === \'wechat\' ? layout.header : null\n  const left = customHeader ? Math.round(customHeader.x * image.width) : Math.round(layout.chat.x * image.width)');
    fingerprint=patch(fingerprint,"  const top = Math.round((platform === 'wechat' ? 34 : platform === 'qq' ? 46 : 14) * scale)","  const top = customHeader ? Math.round(customHeader.y * image.height) : Math.round((platform === 'wechat' ? 34 : platform === 'qq' ? 46 : 14) * scale)");
    fingerprint=patch(fingerprint,'  const bottom = Math.min(', '  const bottom = customHeader ? Math.round((customHeader.y + customHeader.height) * image.height) : Math.min(');
    fingerprint=patch(fingerprint,'  const right = Math.min(', '  const right = customHeader ? Math.round((customHeader.x + customHeader.width) * image.width) : Math.min(');
  }
  for(const [name,source] of [['runtime-engine.cjs',runtime],['agent-client.cjs',agent],['visual-state.cjs',visual],['windows-driver.cjs',driver],['powershell-source.cjs',ps],['conversation-fingerprint.cjs',fingerprint]])await fs.writeFile(file(name),source);
  await installWechatOffscreen(directory);
  await installRecognitionPreview(directory);
  await installLayaNavigation(directory);
}
