import type { OperationalState, Reservation } from "@airline/contracts";
import { Button, Panel, StatusBadge } from "@airline/ui";
import type { SelectionState } from "../../runtime";
import { reservationNames } from "./presentation";
import styles from "./Home.module.css";

export function DeskOverview({ state, selection, openReservation }: { state: OperationalState; selection: SelectionState; openReservation: (reservation: Reservation) => void }) {
  const current = state.reservations.find(reservation => reservation.id === selection.reservationId);
  return <aside className={styles.overview} aria-label="Desk overview"><Panel title="Your recent reservations"><div className={styles.recent}>{selection.recent.map(id => {
    const reservation = state.reservations.find(candidate => candidate.id === id);
    return reservation && <Button key={id} variant="ghost" onClick={() => openReservation(reservation)}><span><strong>{reservation.locator}</strong><span className={styles.secondary}>{reservationNames(reservation, state)}</span></span></Button>;
  })}</div>{!selection.recent.length && <p className={styles.empty}>Opened reservations appear here.</p>}{current && <Button onClick={() => openReservation(current)}>Continue in Lobby</Button>}</Panel><Panel title="Virtual devices"><div className={styles.devices}>{state.devices.map(device => <div className={styles.device} key={device.id}><span>{device.id}{device.gate && <span className={styles.secondary}>Gate {device.gate}</span>}</span><StatusBadge tone={device.state === "online" ? "success" : "warning"}>{device.state}</StatusBadge></div>)}</div>{!state.devices.length && <p className={styles.empty}>No devices are registered in this run.</p>}</Panel></aside>;
}
