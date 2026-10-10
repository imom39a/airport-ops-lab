import type { PassengerLeg, Flight } from "@airline/contracts";
import type { useDesk } from "./api";
export type Desk = ReturnType<typeof useDesk>;
export const fullName = (
  p: { givenName: string; familyName: string } | undefined,
) => (p ? `${p.givenName} ${p.familyName}` : "Traveller");
export const status = (p: PassengerLeg) =>
  p.boarded
    ? "Boarded"
    : p.hold
      ? "Review required"
      : p.accepted
        ? "Accepted"
        : !p.seat
          ? "Seat required"
          : "Not accepted";
export const time = (instant: string | undefined, zone = "America/New_York") =>
  instant
    ? new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: zone,
        timeZoneName: "short",
      }).format(new Date(instant))
    : "—";
export const relative = (f: Flight, n: number) =>
  new Date(new Date(f.estimatedDeparture).getTime() - n * 60000).toISOString();
export const badge = (text: string) => (
  <span
    className={
      "badge " +
      (/^Not accepted$/i.test(text)
        ? ""
        : /failed|Review|Wrong|hold/i.test(text)
          ? "bad"
          : /Accepted|Boarded|Completed|succeeded|online|Current/i.test(text)
            ? "good"
            : /required|pending|Recording|Reconnecting/i.test(text)
              ? "warn"
              : "")
    }
  >
    {text}
  </span>
);
