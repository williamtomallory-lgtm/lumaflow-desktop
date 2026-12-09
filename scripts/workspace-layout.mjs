export function integrateWorkspaceLayout(renderer) {
  const knowledgeButton = "jsxRuntimeExports.jsxs('button',{'aria-current':section==='knowledge'?'page':undefined,className:section==='knowledge'?'active':'',type:'button',onClick:()=>setSection('knowledge'),children:[jsxRuntimeExports.jsx(LumaFeatureIcon,{name:'book'}),jsxRuntimeExports.jsx('span',{children:'知识库'})]}),";
  const catalogButton = knowledgeButton.replaceAll("knowledge", "productCatalog").replace("知识库", "产品库").replace("name:'book'", "name:'archive'");
  const anchors = [
    [knowledgeButton, knowledgeButton + "\n        " + catalogButton],
    ['const [section, setSection] = reactExports.useState(requestedSettingsSection);', `const [section, setPage] = reactExports.useState(requestedSettingsSection);
  const workspaceLayout = lumaFeatures().useWorkspaceLayout(section);
  function setSection(destination) {
    setPage(destination);
    workspaceLayout.enter(destination);
  }
  function goWorkspaceHome() {
    setPage('chat');
    workspaceLayout.goHome();
    window.dispatchEvent(new Event('lf:reception-main'));
  }`],
    ['if(active&&result.status)navigateUnified(result.data.destination)', "if(active&&result.status&&result.data.destination!=='chat')navigateUnified(result.data.destination)"],
    ['className: "settings-shell lf-unified-shell", children:', 'className: "settings-shell lf-unified-shell", "data-workspace-nav": workspaceLayout.main ? "open" : "closed", children:'],
    ['className: "settings-nav", children:', 'className: "settings-nav", id: "lf-workspace-nav", "aria-label": "工作空间导航", hidden: !workspaceLayout.main, children:'],
    ["LumaWorkspaceHeader,{section,runtime:unifiedRuntime,onChat:()=>setSection('chat')}", "LumaWorkspaceHeader,{section,runtime:unifiedRuntime,layout:workspaceLayout,onHome:goWorkspaceHome,onChat:()=>setSection('chat')}"],
    ["LumaPersistentPages,{section,runtimePage:jsxRuntimeExports.jsx(lumaFeatures().SideChatWorkspace,{isActive:section==='chat',children:", "LumaPersistentPages,{section,layout:workspaceLayout,runtimePage:jsxRuntimeExports.jsx(lumaFeatures().SideChatWorkspace,{isActive:section==='chat',sidebarOpen:workspaceLayout.railVisible,wide:workspaceLayout.wide,setSidebar:workspaceLayout.setRail,children:"],
  ];
  for (const [before, after] of anchors) {
    if (renderer.includes(after)) continue;
    if (renderer.split(before).length !== 2) throw Error('Workspace layout anchor changed: ' + before);
    renderer = renderer.replace(before, after);
  }
  return renderer;
}
