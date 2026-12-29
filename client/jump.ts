export interface MessageJumpRequest {
  id: number;
  agentId: string;
  messageId: string | null;
  seq: number | null;
  promptSeq: number | null;
}

let current: MessageJumpRequest | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function requestMessageJump(input: Omit<MessageJumpRequest, "id">) {
  current = { ...input, id: nextId };
  nextId += 1;
  notify();
}

export function getPendingJump(): MessageJumpRequest | null {
  return current;
}

export function clearPendingJump(id: number) {
  if (current?.id !== id) return;
  current = null;
  notify();
}

export function subscribeJump(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
