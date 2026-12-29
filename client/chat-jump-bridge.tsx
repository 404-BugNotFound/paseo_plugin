import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { PluginChatFooterItemProps } from "@getpaseo/plugin/client";
import { clearPendingJump, getPendingJump, subscribeJump } from "./jump";
import { delay, scrollChatToMessage } from "./web";

export function ChatJumpBridge({ agentId }: PluginChatFooterItemProps) {
  const runningRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== "web") {
      const pending = getPendingJump();
      if (pending?.agentId === agentId) clearPendingJump(pending.id);
      return;
    }
    let cancelled = false;
    const run = async () => {
      if (runningRef.current || cancelled) return;
      const pending = getPendingJump();
      if (!pending || pending.agentId !== agentId) return;
      runningRef.current = true;
      try {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (cancelled) return;
          if (await scrollChatToMessage(pending)) break;
          await delay(350);
        }
      } finally {
        runningRef.current = false;
        if (!cancelled) clearPendingJump(pending.id);
        const next = getPendingJump();
        if (!cancelled && next && next.agentId === agentId && next.id !== pending.id) {
          setTimeout(() => {
            void run();
          }, 0);
        }
      }
    };
    void run();
    const unsubscribe = subscribeJump(() => {
      void run();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [agentId]);
  return null;
}
