'use strict'
function deleteHistoryMessage(runtime, entryID, part) {
  if (typeof entryID !== 'string' || !['incoming', 'reply'].includes(part)) throw Error('消息标识无效。')
  const entry = runtime.state.timeline.find(item => item.id === entryID)
  if (!entry) throw Error('这条消息已不存在，请刷新。')
  if (runtime.state.isConfirmingReply || ['sending', 'generating'].includes(entry.status)) throw Error('这条消息正在处理，请完成后再删除。')
  if (runtime.pending?.timelineID === entryID) runtime.discardReply()
  runtime.updateTimeline(entryID, part === 'incoming' ? { hiddenIncoming: true, incomingMessage: '', incomingMessages: [] } : { hiddenReply: true, contents: [] })
}
module.exports = { deleteHistoryMessage }
