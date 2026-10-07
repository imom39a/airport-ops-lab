import type { ProductModuleId } from "@airline/contracts";
/** A compiled allowlist. No URL or server response can inject module code. */
export const modules = [{ id: "station-board" as ProductModuleId, label: "Station Board", path: "station-board", permission: "flight.read", rolloutKey: "ui.station-board", load: () => import("../modules/station-board") }] as const;
