/** A compiled allowlist. No URL or server response can inject module code. */
export const modules = [
  { scope: "workspace", id: "home", label: "Home", path: "home", permission: "passenger.read", rolloutKey: "ui.home", load: () => import("../modules/home") },
  { scope: "workspace", id: "passenger-desk", label: "Passenger Desk", path: "passenger-desk", permission: "passenger.read", rolloutKey: "ui.passenger-desk", load: () => import("../modules/passenger-desk") },
  { scope: "workspace", id: "lab", label: "Lab", path: "lab", permission: "run.control", rolloutKey: "ui.lab", load: () => import("../modules/lab") },
  { scope: "workspace", id: "gate", label: "Gate", path: "gate", permission: "passenger.read", rolloutKey: "ui.gate", load: () => import("../modules/gate") },
  { scope: "workspace", id: "agent-work", label: "Agent work", path: "agent-work", permission: "ai.tasks.read", rolloutKey: "ui.agent-work", load: () => import("../modules/agent-work") },
  { scope: "workspace", id: "station-board", label: "Station Board", path: "station-board", permission: "flight.read", rolloutKey: "ui.station-board", load: () => import("../modules/station-board") },
  { scope: "workspace", id: "sources", label: "Sources", path: "sources", permission: "source.read", rolloutKey: "ui.sources", load: () => import("../modules/sources") },
  { scope: "workspace", id: "client-naming", label: "Client names", path: "client-naming", permission: "workspace.read", rolloutKey: "ui.client-naming", load: () => import("../modules/client-naming") },
  { scope: "workspace", id: "customer-fields", label: "Customer fields", path: "customer-fields", permission: "workspace.read", rolloutKey: "ui.customer-fields", load: () => import("../modules/customer-fields") },
  { scope: "global", id: "workspace-admin", label: "Administration", path: "administration", permission: "administration.access", rolloutKey: "ui.workspace-admin", load: () => import("../modules/administration") },
] as const;
export const workspaceModules = modules.filter(module => module.scope === "workspace");
export const globalModules = modules.filter(module => module.scope === "global");
