/* The shared corner tiers that are not in panel_style (PANEL/CONTROL/
   REGION/FIELD live there): a detail card, a node's icon tile, and a list
   header's icon button. Use these; never write a radius by hand. */
export const DETAIL_RADIUS = 14;
export const NODE_ICON_RADIUS = 9;

const PANEL_RADIUS = 10;
const HEADER_INSET = 5;
const HEADER_HEIGHT = 28;
const HEADER_ICON = 14;
const HEADER_RADIUS = PANEL_RADIUS - HEADER_INSET;

/* A section title's action button (a list's + and the like). */
export const HEADER_ICON_BUTTON = {
  paddingVertical: (HEADER_HEIGHT - HEADER_ICON) / 2,
  paddingHorizontal: (HEADER_HEIGHT - HEADER_ICON) / 2,
  borderRadius: HEADER_RADIUS,
  opacity: 0.55,
  WebkitAppRegion: "no-drag",
  content: {
    prefixIconWrap: { display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 0 },
    icon: { width: HEADER_ICON, height: HEADER_ICON },
  },
};
