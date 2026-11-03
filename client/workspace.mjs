import { createUI } from './ui.mjs';
import { createKnowledgePanel } from './knowledge-panel.mjs';
import { createRecorder } from './recording.mjs';
import { createTeachingComponents } from './teaching-panel.mjs';
import { createUnifiedComponents } from './unified-shell.mjs';
import { createReportsPanel } from './reports-panel.mjs';
import { createInteractionComponents } from './interactions.mjs';
import { createBackgroundComponents } from './background-panel.mjs';
import { createMessageWorkspace } from './message-workspace.mjs';
import { createArchiveWorkspace } from './archive-workspace.mjs';
import { createSideChats } from './side-chats.mjs';

export function createWorkspaceFeatures(React, api, createPortal) {
  const ui = createUI(React, api, createPortal);
  Object.assign(ui, createInteractionComponents(ui));
  Object.assign(ui, createBackgroundComponents(ui));
  const recorder = createRecorder(ui);
  const MessageWorkspace = createMessageWorkspace(ui);
  return { KnowledgePanel: createKnowledgePanel(ui), ReportsPanel: createReportsPanel(ui), MessageWorkspace, ArchiveWorkspace: createArchiveWorkspace(ui, MessageWorkspace), ...createSideChats(ui), ...createTeachingComponents(ui, recorder), ...createUnifiedComponents(ui), Icon: ui.Icon, useLegacyDialogA11y: ui.useLegacyDialogA11y, confirmAction: ui.confirmAction };
}
