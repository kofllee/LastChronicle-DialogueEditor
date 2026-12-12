import { createContext, useContext } from "react";

// Popups opened from inside the graph (menus, lists, hints) follow the graph's zoom.
export const PopupScale = createContext(1);
export const InGraph = createContext(false);

export function useScaledStyle(style?: React.CSSProperties): React.CSSProperties | undefined {
  const s = useContext(PopupScale);
  // CSS zoom (not transform: scale): the popup is laid out at the new size, so its position is measured
// from the real size and it opens next to the field instead of growing out of a corner.
  return s === 1 ? style : { ...style, zoom: s };
}
