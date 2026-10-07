import { Link } from "react-router";
import { Notice } from "@airline/ui";
import type { GlobalModuleContext } from "../../platform/module-context";

export function ReturnDestination({ context }: { context: GlobalModuleContext }) {
  const destination = context.returnDestination;
  if (!destination) return null;
  return destination.available ? <Link className="text-sm font-medium text-accent underline underline-offset-4" to={destination.path}>{destination.label}</Link> : <Notice tone="warning" title="Original Station destination unavailable">Its current access or application availability changed. Choose an authorized workspace to continue.</Notice>;
}
