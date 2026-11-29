import type { OperationalState, Reservation } from "@airline/contracts";
import { Button, DeveloperOnly, Panel, StatusBadge } from "@airline/ui";
import type { Desk } from "../../platform/desk";
import type { SelectionState } from "../../runtime";
import { reservationNames } from "./presentation";
import styles from "./Home.module.css";

const deviceNames = { passPrinter: "Boarding pass printer", bagTagPrinter: "Bag tag printer", reader: "Gate reader" } as const;

export function DeskOverview({ state, selection, desk = "lobby", openReservation }: { state: OperationalState; selection: SelectionState; desk?: Desk; openReservation: (reservation: Reservation) => void }) {
  const current = state.reservations.find(reservation => reservation.id === selection.reservationId);
  const devices = state.devices.filter(device => desk === "gate" ? device.type === "reader" : device.type !== "reader");
  return <aside className={styles.overview} aria-label="Desk overview">{desk === "lobby" && <Panel title="Reservations you opened"><div className={styles.recent}>{selection.recent.map(id => {
    const reservation = state.reservations.find(candidate => candidate.id === id);
    return reservation && <Button key={id} variant="ghost" onClick={() => openReservation(reservation)}><span><strong>{reservation.locator}</strong><span className={styles.secondary}>{reservationNames(reservation, state)}</span></span></Button>;
  })}</div>{!selection.recent.length && <p className={styles.empty}>Opened reservations appear here.</p>}{current && <Button onClick={() => openReservation(current)}>Continue in Lobby</Button>}</Panel>}<Panel title={desk === "gate" ? "Reader" : "Printers"}><div className={styles.devices}>{devices.map(device => <div className={styles.device} key={device.id}><span>{deviceNames[device.type]}<DeveloperOnly inline> · {device.id}</DeveloperOnly>{device.gate && <span className={styles.secondary}>Gate {device.gate}</span>}</span><StatusBadge tone={device.state === "online" ? "success" : "warning"}>{device.state}</StatusBadge></div>)}</div>{!devices.length && <p className={styles.empty}>{desk === "gate" ? "No reader is set up." : "No printers are set up."}</p>}</Panel></aside>;
}
