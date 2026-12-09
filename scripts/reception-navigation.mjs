export function integrateReceptionNavigation(renderer) {
  const anchors = [
    ["className:section==='chat'?'active':'',type:'button',onClick:()=>setSection('chat')",
      "className:section==='chat'?'active':'',type:'button',onClick:()=>{setSection('chat');window.dispatchEvent(new Event('lf:reception-main'))}"],
    ['function RuntimeChat({onRuntimeState}) {', 'function RuntimeChat({onRuntimeState,receptionTitle}) {'],
    ["children:'当前会话'", "title:receptionTitle,children:receptionTitle||'主对话'"],
    ['jsxRuntimeExports.jsx("p", { children: content2.text }, index2) : /* @__PURE__ */ jsxRuntimeExports.jsx(AttachmentCard',
      'jsxRuntimeExports.jsx(lumaFeatures().ReceptionMarkdown, { text: content2.text }, index2) : /* @__PURE__ */ jsxRuntimeExports.jsx(AttachmentCard'],
  ];
  for (const [before, after] of anchors) {
    if (renderer.includes(after)) continue;
    if (renderer.split(before).length !== 2) throw Error('Reception renderer anchor changed: ' + before.slice(0, 85));
    renderer = renderer.replace(before, after);
  }
  return renderer;
}
