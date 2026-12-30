/**
 * On compact layouts Paseo renders a plugin sidebar view inside a frame that reserves the
 * floating controls' height as bottom padding (bottom safe area + 12 + 48). Extending the view
 * by this overhang lets the list scroll behind the floating controls and fade under the host's
 * scrim, the way Paseo's own sidebar list does, instead of being clipped at the controls' top
 * edge. The overhang is larger than any phone's reserved padding so the whole strip is covered.
 */
export const COMPACT_BOTTOM_OVERHANG = 120;
/** Bottom content padding so the last row clears the floating controls (overhang + 12). */
export const COMPACT_LIST_BOTTOM_PADDING = COMPACT_BOTTOM_OVERHANG + 12;
