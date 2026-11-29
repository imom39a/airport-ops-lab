import { useEffect } from "react";
import { Navigate } from "react-router";
import { setDesk, type Desk } from "./desk";

/** A desk opened with nothing selected goes to its landing screen and remembers the desk. */
export function DeskRedirect({ desk, to }: { desk: Desk; to: string }) {
  useEffect(() => { setDesk(desk); }, [desk]);
  return <Navigate replace to={to} />;
}
