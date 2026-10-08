import { useEffect, useSyncExternalStore } from "react";
import type { NamingController } from "../../runtime";

export function useNaming(owner: NamingController) {
  const frame = useSyncExternalStore(owner.subscribe, owner.snapshot);
  useEffect(() => { void owner.refresh(); }, [owner]);
  return frame;
}
