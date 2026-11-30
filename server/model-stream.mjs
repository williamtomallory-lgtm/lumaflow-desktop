// Only assistant content enters the draft preview. Reasoning and tool deltas
// never become visible text or part of the final decision.
export async function readModelStream(body, style, onText, limit) {
  const decoder = new TextDecoder();
  let buffer = '', text = '', model, usage, finishReason;
  let finished = false, terminal = false;
  function frame(raw) {
    const data = raw.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { finished = terminal = true; return; }
    const event = JSON.parse(data);
    if (event.error || ['error', 'response.failed'].includes(event.type)) throw new Error('模型中断了回复流。');
    let delta;
    if (style === 'responses') {
      if (event.type === 'response.output_text.delta') delta = event.delta;
      if (['response.completed', 'response.incomplete'].includes(event.type)) {
        finished = terminal = true;
        model = event.response?.model || model;
        usage = event.response?.usage || usage;
        if (event.type === 'response.incomplete') finishReason = 'length';
      }
    } else {
      const choice = event.choices?.[0];
      delta = choice?.delta?.content;
      if (choice?.finish_reason) { finishReason = choice.finish_reason; finished = true; }
      model = event.model || model;
      usage = event.usage || usage;
    }
    if (typeof delta !== 'string' || !delta) return;
    text += delta;
    if (text.length > limit) throw new Error('模型回复流过大。');
    onText(text);
  }
  function drain() {
    let boundary;
    while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
      const raw = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      frame(raw);
    }
    if (buffer.length > 2 * 1024 * 1024) throw new Error('模型回复流事件过大。');
  }
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    drain();
    if (terminal) break;
  }
  buffer += decoder.decode();
  drain();
  if (buffer.trim()) frame(buffer);
  if (!finished) throw new Error('模型回复流未正常完成。');
  return { model, usage, output_text: text, choices: [{ message: { content: text }, finish_reason: finishReason }] };
}

// Inspect the JSON prefix, including an open text string. Decode only complete
// escape sequences. Keep structural metadata and attachment IDs out of the UI.
export function decisionPreview(raw) {
  const tokens = /"((?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)("?|$)|[{}[\]:,]|[^\s{}[\]:,"]+/gu;
  const stack = [], messages = [];
  let root;
  for (const token of raw.replace(/^\s*(?:\x60\x60\x60(?:json)?\s*)?/i, '').matchAll(tokens)) {
    const value = token[0], parent = stack.at(-1);
    if (value === '{' || value === '[') {
      const frame = { object: value === '{', key: undefined, readingKey: true };
      if (!parent && frame.object) root = frame;
      if (parent && parent === root && !frame.object && parent.key === 'contents') frame.contents = true;
      if (parent?.contents && frame.object) { frame.part = {}; messages.push(frame.part); }
      stack.push(frame);
    } else if (!parent) {
      break;
    } else if (value === '}' || value === ']') {
      stack.pop();
    } else if (value === ',') {
      parent.readingKey = true;
      parent.key = undefined;
    } else if (token[1] !== undefined && parent.object) {
      const decoded = JSON.parse('"' + token[1] + '"');
      const closed = token[2] === '"';
      if (parent.readingKey) {
        if (!closed) break;
        parent.key = decoded;
        parent.readingKey = false;
      } else if (parent === root && parent.key === 'decision' && closed) {
        root.decision = decoded;
      } else if (parent.part && (parent.key === 'text' || parent.key === 'type' && closed)) {
        parent.part[parent.key] = decoded.replace(/[\uD800-\uDBFF]$/u, '');
      }
      if (!closed) break;
    }
  }
  return root?.decision === 'reply' ? messages.filter(part => part.type === 'text').map(part => part.text || '').filter(Boolean).join('\n') : '';
}
