import { useEffect, useRef } from "react";
import { Text } from "react-native";
import { setHoverTitle } from "./web";

/**
 * Ref for a `Text` element whose full text should appear as a native browser tooltip after the
 * mouse rests on it. Use on titles that may truncate with an ellipsis.
 */
export function useHoverTitleRef(text: string | null | undefined) {
  const ref = useRef<Text>(null);
  // No dependency array: the title Text can remount (for example after the rename editor closes)
  // while the text stays the same, and the new node still needs its tooltip attribute.
  useEffect(() => {
    setHoverTitle(ref.current, text);
  });
  return ref;
}
