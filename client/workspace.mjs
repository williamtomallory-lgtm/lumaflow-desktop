import { createUI } from './ui.mjs';
import { createKnowledgePanel } from './knowledge-panel.mjs';
import { createRecorder } from './recording.mjs';
import { createTeachingComponents } from './teaching-panel.mjs';
import { createUnifiedComponents } from './unified-shell.mjs';
import { createReportsPanel } from './reports-panel.mjs';
import { createInteractionComponents } from './interactions.mjs';

export function createWorkspaceFeatures(React, api, createPortal) {
  const ui = createUI(React, api, createPortal);
  Object.assign(ui, createInteractionComponents(ui));
  const recorder = createRecorder(ui);
  return { KnowledgePanel: createKnowledgePanel(ui), ReportsPanel: createReportsPanel(ui), ...createTeachingComponents(ui, recorder), ...createUnifiedComponents(ui), Icon: ui.Icon, useLegacyDialogA11y: ui.useLegacyDialogA11y, confirmAction: ui.confirmAction };
}
