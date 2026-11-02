import { createUI } from './ui.mjs';
import { createKnowledgePanel } from './knowledge-panel.mjs';
import { createRecorder } from './recording.mjs';
import { createTeachingComponents } from './teaching-panel.mjs';
import { createUnifiedComponents } from './unified-shell.mjs';

export function createWorkspaceFeatures(React, api) {
  const ui = createUI(React, api);
  const recorder = createRecorder(ui);
  return { KnowledgePanel: createKnowledgePanel(ui), ...createTeachingComponents(ui, recorder), ...createUnifiedComponents(ui), Icon: ui.Icon };
}
