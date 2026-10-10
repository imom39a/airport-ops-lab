import { useState } from "react";
import type {
  PassengerLeg,
  Flight,
  OperationalState,
  Passenger,
  Reservation,
} from "@airline/contracts";
import { type Desk } from "./presentation";
import { Plane, ArrowRight } from "lucide-react";
import { TaskTabs, TaskPanel } from "./TaskTabs";

export function Entry({
  desk,
  onReturn,
  onWorkspaces,
}: {
  desk: Desk;
  onReturn?: () => void;
  onWorkspaces: () => void;
}) {
  const [preset, setPreset] = useState("normal"),
    [password, setPassword] = useState(""),
    [token, setToken] = useState(""),
    [entry, setEntry] = useState("visitor");
  return (
    <div className="entry">
      <div className="entry-brand">
        <Plane /> AIRLINE OPS LAB <span>SIMULATION</span>
      </div>
      <section className="entry-card">
        {onReturn && <button onClick={onReturn}>Return to current desk</button>}
        <button onClick={onWorkspaces}>Workspaces</button>
        <div className="eyebrow">OPERATIONS DESK</div>
        <h1>A departure, from desk to gate.</h1>
        <p>
          Work through a complete domestic departure with synthetic travellers
          and virtual devices. Your visitor demo is private.
        </p>
        <TaskTabs id="entry" label="Access options" items={["Visitor demo", "Staff lab", "Join invitation"]}
          value={entry === "visitor" ? "Visitor demo" : entry === "staff" ? "Staff lab" : "Join invitation"}
          onChange={value => setEntry(value === "Visitor demo" ? "visitor" : value === "Staff lab" ? "staff" : "invite")} />
        <TaskPanel id="entry" items={["Visitor demo", "Staff lab", "Join invitation"]}
          value={entry === "visitor" ? "Visitor demo" : entry === "staff" ? "Staff lab" : "Join invitation"}>
        {entry === "visitor" ? (
          <>
            <label>
              Demo scenario
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
              >
                <option value="normal">Normal departure</option>
                <option value="core-recovery">Core recovery</option>
                <option value="station-operations">Station operations</option>
              </select>
            </label>
            <p className="subtle">
              Starts paused at 13:15 EDT. Normal includes seats, check-in, bags,
              boarding, and closeout. Core recovery adds a gate change, delay,
              and output failure. Station operations adds inbound schedules,
              explicit aircraft movements, overnight flights, and partial feeds.
            </p>
            <button
              className="primary"
              disabled={desk.busy || !desk.session}
              onClick={() => desk.start(preset)}
            >
              Start private demo <ArrowRight size={16} />
            </button>
          </>
        ) : entry === "staff" ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await desk.signin(password);
                setPassword("");
              } catch (error) {
                desk.setError((error as Error).message);
              }
            }}
          >
            {!desk.session?.staff ? (
              <>
                <label>
                  Staff password
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                <button
                  className="primary"
                  disabled={desk.busy || !desk.session}
                >
                  Sign in to staff lab
                </button>
              </>
            ) : (
              <>
                <label>
                  Staff preset
                  <select
                    value={preset}
                    onChange={(e) => setPreset(e.target.value)}
                  >
                    <option value="normal">Normal departure</option>
                    <option value="core-recovery">Core recovery</option>
                    <option value="station-operations">Station operations</option>
                    <option value="empty-lab">Empty lab</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="primary"
                  onClick={() => desk.start(preset, "staff")}
                >
                  Create staff run
                </button>
              </>
            )}
          </form>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await desk.join(token);
              } catch (error) {
                desk.setError((error as Error).message);
              }
            }}
          >
            <label>
              Invitation token
              <input
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
              />
            </label>
            <button className="primary" disabled={desk.busy || !desk.session}>
              Join shared run
            </button>
          </form>
        )}
        </TaskPanel>
        {desk.error && (
          <div className="notice" role="alert">
            {desk.error}
          </div>
        )}
      </section>
      <p className="entry-disclosure">
        An internal airline operations lab. All records are synthetic. No live
        airline system is connected.
      </p>
    </div>
  );
}
