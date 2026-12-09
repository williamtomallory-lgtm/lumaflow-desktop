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
import { createReplyPolicyPanel } from './reply-policy-panel.mjs';
import { createWechatRecognition } from './wechat-recognition-panel.mjs';
import { createReceptionConsole } from './reception-console.mjs';
import {createWechatWindowComponents} from './wechat-window-panel.mjs';
import {createRuntimeLogComponents} from './runtime-log-panel.mjs';
import {createConversationMerge} from './conversation-merge.mjs';
import { createReceptionMessages } from './reception-messages.mjs';

export function createWorkspaceFeatures(React, api, createPortal) {
  const ui = createUI(React, api, createPortal);
  Object.assign(ui, createInteractionComponents(ui));
  Object.assign(ui, createBackgroundComponents(ui));
  Object.assign(ui,createWechatWindowComponents(ui),createRuntimeLogComponents(ui));
  ui.ConversationMerge=createConversationMerge(ui);
  const recognition=createWechatRecognition(ui);Object.assign(ui,recognition);
  const recorder = createRecorder(ui);
  const sideChats = createSideChats(ui);
  Object.assign(ui,sideChats);
  const messages = createReceptionMessages(ui);
  Object.assign(ui, messages);
  const MessageWorkspace = createMessageWorkspace(ui);
  return { ...recognition, ...messages, ReceptionConsole:createReceptionConsole(ui), ReplyPolicyPanel: createReplyPolicyPanel(ui), KnowledgePanel: createKnowledgePanel(ui), ReportsPanel: createReportsPanel(ui), MessageWorkspace, ArchiveWorkspace: createArchiveWorkspace(ui, MessageWorkspace), ...sideChats, ...createTeachingComponents(ui, recorder), ...createUnifiedComponents(ui), Icon: ui.Icon, useLegacyDialogA11y: ui.useLegacyDialogA11y, confirmAction: ui.confirmAction };
}
