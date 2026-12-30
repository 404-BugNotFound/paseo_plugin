import { useEffect, useRef } from "react";
import { Text } from "react-native";
import { setHoverTitle } from "./web";

/**
 * Ref for a `Text` element whose full text should appear as a native browser tooltip after the
 * mouse rests on it. Use on titles that may truncate with an ellipsis.
 */
export function useHoverTitleRef(text: string | null | undefined) {
  const ref = useRef<Text>(null);
  useEffect(() => {
    setHoverTitle(ref.current, text);
  }, [text]);
  return ref;
}
