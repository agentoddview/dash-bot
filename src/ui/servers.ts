import { getServerColor } from "./colors.js";

export function resolveServerDisplayLabel(serverId: string, displayLabel?: string) {
  return displayLabel ?? getServerColor(serverId).name;
}
