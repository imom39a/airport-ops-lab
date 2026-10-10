import { flightWorkLimit } from "@airline/operational-client";
import { useEffect, useRef, useState } from "react";
import type {
  Flight,
  AddFlightInput,
  FlightPreview,
} from "@airline/contracts";
import { time, relative, type Desk } from "./presentation";
import type { InvitationReply } from "./api";
import { X } from "lucide-react";
import { ActionFeedback } from "./TaskTabs";

export function Controls({
  desk,
  role,
  flight,
  close,
  changeAccess,
}: {
  changeAccess: () => void;
  desk: Desk;
  role: string;
  flight: Flight | undefined;
  close: () => void;
}) {
  const departureZone = desk.snapshot!.state.stations.find(
    (s) => s.code === flight?.departureStation,
  )?.timeZone;
  const drawerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    drawerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const controls = Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary",
        ) ?? [],
      ).filter((el) => el.getClientRects().length);
      const first = controls[0],
        last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, []);
  const [speed, setSpeed] = useState(desk.snapshot!.clock.speed),
    [milestone, setMilestone] = useState("boarding-open"),
    [gate, setGate] = useState("B18"),
    [delay, setDelay] = useState("15"),
    [inviteRole, setInviteRole] = useState("airport-agent"),
    [invite, setInvite] = useState<InvitationReply | null>(null),
    [resetConfirm, setResetConfirm] = useState(false);
  const [faultWorkstation, setFaultWorkstation] = useState(
    desk.workstation?.workstationId ?? "",
  );
  const facilitator = role === "facilitator",
    control = facilitator || role === "visitor-agent";
  const disabled =
    desk.busy ||
    !desk.workstation ||
    !!desk.uncertain ||
    desk.freshness !== "Current" ||
    desk.snapshot!.run.status !== "active";
  return (
    <div className="drawer-backdrop" onClick={close}>
      <section
        ref={drawerRef}
        className="controls-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Run controls"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-chrome">
          <div className="sheet-heading">
            <h2>Run controls</h2>
            <button aria-label="Close run controls" onClick={close}>
              <X size={17} />
            </button>
          </div>
          <div className="controls-feedback" role="region" aria-label="Run control feedback">
            <ActionFeedback desk={desk} commands={["resume", "pause", "setSpeed", "step", "advance", "reset", "changeGateAndDelay", "observeFlightMovement", "failNextOutput", "delayLiveDelivery", "loseNextReply", "expireHistory", "addFlight", ...(desk.uncertain ? [desk.uncertain.envelope.command] : [])]} />
            {desk.error && !desk.uncertain && desk.error !== desk.receipt?.outcome.message && <div className="task-feedback warning" role="alert">{desk.error}</div>}
          </div>
        </div>
        <div className="drawer-body">
          <button onClick={changeAccess}>
            Staff sign-in or join another run
          </button>
          <div className="eyebrow">
            SIMULATION · {desk.snapshot!.run.preset.replaceAll("-", " ")}
          </div>
          <h3>
            {time(
              desk.snapshot!.clock.simulationTime,
              desk.snapshot!.state.stations.find(
                (s) => s.code === desk.workstation?.station,
              )?.timeZone,
            )}{" "}
            · {desk.snapshot!.clock.state}
          </h3>
          {control ? (
            <>
              <div className="control-row">
                <button
                  disabled={disabled}
                  onClick={() =>
                    desk.command(
                      desk.snapshot!.clock.state === "paused"
                        ? "resume"
                        : "pause",
                    )
                  }
                >
                  {desk.snapshot!.clock.state === "paused"
                    ? "Resume simulation"
                    : "Pause simulation"}
                </button>
                <label>
                  Speed
                  <select
                    value={speed}
                    onChange={(e) => {
                      const value = Number(e.target.value) as typeof speed;
                      setSpeed(value);
                      desk.command("setSpeed", { speed: value });
                    }}
                  >
                    {[1, 4, 8, ...(facilitator ? [16] : [])].map((x) => (
                      <option key={x} value={x}>
                        {x}×
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button disabled={disabled} onClick={() => desk.command("step")}>
                Step next activity
              </button>
              {flight && (
                <div className="milestone">
                  <label>
                    Advance to milestone
                    <select
                      value={milestone}
                      onChange={(e) => setMilestone(e.target.value)}
                    >
                      <option value="boarding-open">
                        Boarding opens ·{" "}
                        {time(relative(flight, 30), departureZone)}
                      </option>
                      <option value="check-in-close">
                        Check-in closes ·{" "}
                        {time(relative(flight, 30), departureZone)}
                      </option>
                      <option value="boarding-close">
                        Boarding closes ·{" "}
                        {time(relative(flight, 5), departureZone)}
                      </option>
                      <option value="closeout">
                        Closeout time ·{" "}
                        {time(relative(flight, 5), departureZone)}
                      </option>
                    </select>
                  </label>
                  <button
                    disabled={disabled}
                    onClick={() =>
                      desk.command("advance", {
                        flightLegId: flight.id,
                        milestone,
                      })
                    }
                  >
                    Advance and pause
                  </button>
                  <p className="subtle">
                    Processes intervening activity in order. Boarding and
                    closeout still need your action.
                  </p>
                </div>
              )}
              <hr />
              <button onClick={() => setResetConfirm(true)}>
                Reset this demo
              </button>
              {resetConfirm && (
                <div className="notice">
                  <p>
                    Reset creates a new run. Invited desks must explicitly join
                    the replacement.
                  </p>
                  <button
                    disabled={disabled}
                    onClick={async () => {
                      const r = await desk.command("reset");
                      const replacement = r?.outcome.details?.replacementRunId;
                      if (replacement) {
                        await desk.rejoin();
                        await desk.register("lobby");
                        close();
                      } else {
                        await desk.refresh(desk.snapshot!.runId);
                        setResetConfirm(false);
                      }
                    }}
                  >
                    Confirm reset
                  </button>
                </div>
              )}
            </>
          ) : (
            <p>
              Your role can follow this operation without changing run controls.
            </p>
          )}
          {facilitator && (
            <>
              <hr />
              <h3>Staff facilitator</h3>
              {flight && (
                <form
                  aria-label="Change flight gate and delay"
                  onSubmit={(e) => {
                    e.preventDefault();
                    desk.command(
                      "changeGateAndDelay",
                      {
                        flightLegId: flight.id,
                        gate,
                        delayMinutes: Number(delay),
                      },
                      { flightRevision: flight.revision },
                    );
                  }}
                >
                  <p className="subtle">{flight.displayFlight} · {flight.departureLocalDate ?? flight.originDate} · Gate {flight.gate}</p>
                  <div className="control-row">
                    <label>
                      New gate
                      <input
                        value={gate}
                        onChange={(e) => setGate(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      Delay (minutes)
                      <input
                        type="number"
                        min="1"
                        max="180"
                        value={delay}
                        onChange={(e) => setDelay(e.target.value)}
                        required
                      />
                    </label>
                  </div>
                  <p className="prerequisite">{flightWorkLimit(flight)}</p><button disabled={disabled || !!flightWorkLimit(flight)}>Change gate and delay</button>
                </form>
              )}
              <label>
                Output fault device
                <select id="fault-device">
                  {desk
                    .snapshot!.state.devices.filter((d) => d.type !== "reader")
                    .map((d) => (
                      <option key={d.id}>{d.id}</option>
                    ))}
                </select>
              </label>
              <button
                disabled={disabled}
                onClick={() =>
                  desk.command("failNextOutput", {
                    deviceId: (
                      document.getElementById(
                        "fault-device",
                      ) as HTMLSelectElement
                    ).value,
                  })
                }
              >
                Fail next virtual output
              </button>
              <hr />
              <h3>Share this run</h3>
              <label>
                Invitation role
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                >
                  <option value="airport-agent">Airport agent</option>
                  <option value="observer">Observer · read only</option>
                </select>
              </label>
              <button
                onClick={async () => {
                  try {
                    setInvite(
                      await desk.request<InvitationReply>(
                        `/runs/${desk.snapshot!.runId}/invitations`,
                        { role: inviteRole },
                      ),
                    );
                  } catch (e) {
                    desk.setError((e as Error).message);
                  }
                }}
              >
                Create single-use invitation
              </button>
              {invite && (
                <label>
                  Invitation token · expires{" "}
                  {new Date(invite.expiresAt).toLocaleTimeString()}
                  <input
                    readOnly
                    value={invite.token}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              )}
              <hr />
              <AddFlight desk={desk} disabled={disabled} />
              <hr />
              <h3>Staff diagnostics</h3>
              <p className="subtle">
                These exercise delivery recovery for the selected workstation.
                Authority still records valid operations.
              </p>
              <label>
                Delivery test workstation
                <select
                  value={faultWorkstation}
                  onChange={(e) => setFaultWorkstation(e.target.value)}
                >
                  {desk.snapshot!.state.workstations.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.mode === "gate" ? "Gate" : "Lobby"} desk ·{" "}
                      {w.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="diagnostic-actions">
                <button
                  disabled={disabled}
                  onClick={() =>
                    desk.command("delayLiveDelivery", {
                      workstationId: faultWorkstation,
                      delayMs: 5000,
                    })
                  }
                >
                  Delay live delivery 5 seconds
                </button>
                <button
                  disabled={disabled}
                  onClick={() =>
                    desk.command("loseNextReply", {
                      workstationId: faultWorkstation,
                    })
                  }
                >
                  Lose next successful reply
                </button>
                <button
                  disabled={disabled}
                  onClick={() => desk.command("expireHistory")}
                >
                  Exercise history recovery
                </button>
                <button
                  disabled={disabled}
                  onClick={() =>
                    desk.command("delayLiveDelivery", {
                      workstationId: faultWorkstation,
                      delayMs: 0,
                    })
                  }
                >
                  Restore normal delivery
                </button>
              </div>
              <p className="subtle">
                Applied sequence {desk.view!.appliedSequence} · {desk.freshness}
              </p>
              <button
                onClick={async () => {
                  try {
                    const data = await desk.request(
                      `/runs/${desk.snapshot!.runId}/export`,
                    );
                    const url = URL.createObjectURL(
                      new Blob([JSON.stringify(data, null, 2)], {
                        type: "application/json",
                      }),
                    );
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "airline-run-export.json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  } catch (e) {
                    desk.setError((e as Error).message);
                  }
                }}
              >
                Export experiment
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
export function AddFlight({
  desk,
  disabled,
}: {
  desk: Desk;
  disabled: boolean;
}) {
  const [values, setValues] = useState<AddFlightInput>({
      flightNumber: "410",
      departureStation: "JFK",
      arrivalStation: "BOS",
      departureLocalDate: "2026-10-04",
      departureLocalTime: "15:00",
      durationMinutes: 75,
      gate: "B20",
      layoutId: "demo-narrowbody-120",
      profile: "small",
    }),
    [preview, setPreview] = useState<
      | (FlightPreview & {
          previewId: string;
          flight: Flight;
          validationFailures: string[];
          policyVersion?: string;
        })
      | null
    >(null),
    [error, setError] = useState("");
  const change = <K extends keyof AddFlightInput>(
    key: K,
    value: AddFlightInput[K],
  ) => {
    setValues((v) => ({ ...v, [key]: value }));
    setPreview(null);
  };
  return (
    <details>
      <summary>Add a synthetic flight</summary>
      <form
        className="add-flight"
        onSubmit={async (e) => {
          e.preventDefault();
          if (disabled) return;
          try {
            setPreview(
              await desk.request<
                FlightPreview & {
                  previewId: string;
                  flight: Flight;
                  validationFailures: string[];
                  policyVersion?: string;
                }
              >(`/runs/${desk.snapshot!.runId}/flights/preview`, values),
            );
            setError("");
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        {(
          [
            ["flightNumber", "Lab flight number"],
            ["departureStation", "Origin station"],
            ["arrivalStation", "Destination station"],
            ["departureLocalDate", "Origin local date"],
            ["departureLocalTime", "Local departure time"],
            ["durationMinutes", "Duration (minutes)"],
            ["gate", "Gate"],
          ] as [keyof AddFlightInput, string][]
        ).map(([key, title]) => (
          <label key={key}>
            {title}
            <input
              required
              type={
                key === "departureLocalDate"
                  ? "date"
                  : key === "departureLocalTime"
                    ? "time"
                    : key === "durationMinutes"
                      ? "number"
                      : "text"
              }
              value={values[key]}
              onChange={(e) =>
                change(
                  key,
                  key === "durationMinutes"
                    ? Number(e.target.value)
                    : e.target.value,
                )
              }
            />
          </label>
        ))}
        <label>
          Aircraft seat layout
          <select
            value={values.layoutId}
            onChange={(e) => change("layoutId", e.target.value)}
          >
            <option value="demo-narrowbody-120">
              Demo narrowbody · 120 seats · Premium / Main
            </option>
          </select>
        </label>
        <label>
          Manifest profile
          <select
            value={values.profile}
            onChange={(e) =>
              change("profile", e.target.value as AddFlightInput["profile"])
            }
          >
            <option value="small">Small · 18 travellers</option>
            <option value="standard">Standard · 96 travellers</option>
          </select>
        </label>
        <button disabled={disabled}>Preview exact records</button>
      </form>
      {error && <div className="notice">{error}</div>}
      {preview && (
        <div className="flight-preview">
          <h4>Immutable flight preview</h4>
          <p>
            {preview.flight?.displayFlight} · {preview.flight?.departureStation}{" "}
            → {preview.flight?.arrivalStation}
          </p>
          <p>
            Departure{" "}
            {time(
              preview.flight?.scheduledDeparture,
              desk.snapshot!.state.stations.find(
                (s) => s.code === preview.flight?.departureStation,
              )?.timeZone,
            )}{" "}
            ·{" "}
            {
              desk.snapshot!.state.stations.find(
                (s) => s.code === preview.flight?.departureStation,
              )?.timeZone
            }{" "}
            · UTC {preview.flight?.scheduledDeparture}
          </p>
          <p>
            Arrival{" "}
            {time(
              preview.flight?.scheduledArrival,
              desk.snapshot!.state.stations.find(
                (s) => s.code === preview.flight?.arrivalStation,
              )?.timeZone,
            )}{" "}
            ·{" "}
            {
              desk.snapshot!.state.stations.find(
                (s) => s.code === preview.flight?.arrivalStation,
              )?.timeZone
            }{" "}
            · UTC {preview.flight?.scheduledArrival}
          </p>
          <dl>
            {Object.entries({
              Passengers: preview.records.passengers.length,
              Reservations: preview.records.reservations.length,
              "Seats assigned": preview.counts.seatsAssigned,
              "Bags accepted": preview.counts.bagsAccepted,
              "Passengers accepted": preview.counts.accepted,
              "Passengers boarded": preview.counts.boarded,
              "Bags loaded": preview.counts.bagsLoaded,
            }).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
          <p>Seed {preview.seed}</p>
          <dl aria-label="Preview versions">
            {Object.entries(preview.versions).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>Exact synthetic records</summary>
            {(
              [
                "passengers",
                "reservations",
                "seats",
                "bags",
                "passengerLegs",
                "boardingDocuments",
                "segments",
                "coupons",
                "flights",
              ] as const
            ).map((collection) => (
              <details key={collection}>
                <summary>
                  {collection} · {preview.records[collection].length} records
                </summary>
                <pre>
                  {JSON.stringify(preview.records[collection], null, 2)}
                </pre>
              </details>
            ))}
          </details>
          <details>
            <summary>Background schedule</summary>
            <pre>{JSON.stringify(preview.schedule, null, 2)}</pre>
          </details>
          <p>Valid until {new Date(preview.expiresAt).toLocaleTimeString()}</p>
          {preview.validationFailures?.length ? (
            <div className="notice">
              {preview.validationFailures.join(" · ")}
            </div>
          ) : (
            <button
              className="primary"
              disabled={disabled}
              onClick={async () => {
                if (disabled) return;
                const r = await desk.command("addFlight", {
                  previewId: preview.previewId,
                });
                if (r?.outcome.status === "committed") setPreview(null);
              }}
            >
              Add previewed flight
            </button>
          )}
        </div>
      )}
    </details>
  );
}
