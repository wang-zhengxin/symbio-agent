import { redact } from './runtimes.js';

export function runtimeOutput(emit) {
  let output = '', started = false, pending = '', timer;
  function flush() {
    clearTimeout(timer); timer = undefined;
    if (pending) emit('message.delta',{text:redact(pending)});
    pending = '';
  }
  return {
    text(value) {
      if (typeof value !== 'string' || !value) return;
      if (!started) { started = true; emit('runtime.first_output',{}); }
      output = (output + value).slice(-48_000);
      pending += value;
      if (pending.length > 8000) flush();
      else timer ??= setTimeout(flush,100);
    },
    final() {
      flush();
      if (output.trim()) emit('message.final',{text:redact(output)});
      return Boolean(output.trim());
    },
    flush,
  };
}

export function acpUpdates(emit, output) {
  const calls = new Map();
  return (update = {}) => {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.content?.type === 'text') output.text(update.content.text);
        break;
      case 'agent_thought_chunk':
        emit('run.activity',{label:'分析任务',phase:'thinking'});
        break;
      case 'plan':
        emit('plan.updated',{plan:(update.entries ?? []).slice(0,100).map(entry => ({
          step:redact(entry.content).slice(0,1200), status:entry.status === 'in_progress' ? 'inProgress' : entry.status,
        }))});
        break;
      case 'tool_call':
      case 'tool_call_update': {
        if (!update.toolCallId) break;
        const before = calls.get(update.toolCallId);
        const call = {...before,...update};
        const event = {id:call.toolCallId,label:redact(call.kind ?? call.name ?? '工具').slice(0,120),
          summary:redact(call.title).slice(0,1000),status:call.status};
        if (!before) emit('tool.started',{...event,status:'in_progress'});
        if (['completed','failed'].includes(call.status) && !['completed','failed'].includes(before?.status)) {
          emit(call.status === 'completed' ? 'tool.completed' : 'tool.failed',event);
        }
        calls.set(update.toolCallId,call);
        break;
      }
    }
  };
}
