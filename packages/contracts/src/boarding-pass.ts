import { z } from "zod";

/** Measured synthetic profile, never a real-carrier authenticity claim. */
export const LAB_BCBP_PROFILE = "lab-bcbp-v1" as const;
export const LTM_BCBP_PROFILE = "ltm-bcbp-v1" as const;

export class LabBcbpError extends Error {
  constructor(public readonly code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "LabBcbpError";
  }
}

const dateSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}$/).refine(value => {
  const instant = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
}, "Use an exact valid calendar date.");
export const labBcbpInputSchema = z.strictObject({
  passengerName: z.string().min(1).max(20).regex(/^[A-Z0-9 /'-]+$/),
  reservationLocator: z.string().min(1).max(7).regex(/^[A-Z0-9]+$/),
  departureAirport: z.string().regex(/^[A-Z]{3}$/),
  arrivalAirport: z.string().regex(/^[A-Z]{3}$/),
  flightNumber: z.string().regex(/^\d{1,5}$/),
  flightDate: dateSchema,
  compartmentCode: z.string().regex(/^[YJ]$/),
  seatNumber: z.string().regex(/^\d{1,3}[A-Z]$/),
  checkInSequenceNumber: z.string().regex(/^\d{1,5}$/),
  issuanceDate: dateSchema,
  issuanceReference: z.string().regex(/^[A-F0-9]{32}$/),
});

export interface LabBcbpInput {
  passengerName: string;
  reservationLocator: string;
  departureAirport: string;
  arrivalAirport: string;
  flightNumber: string;
  flightDate: string;
  compartmentCode: string;
  seatNumber: string;
  checkInSequenceNumber: string;
  issuanceDate: string;
  issuanceReference: string;
}

const dayOfYear = (date: string) => {
  const year = Number(date.slice(0, 4));
  return String((Date.parse(`${date}T00:00:00.000Z`) - Date.UTC(year, 0, 1)) / 86_400_000 + 1).padStart(3, "0");
};

/** Encodes frozen issuance facts. It does not choose or manufacture an issuance. */
export function encodeLabBcbp(input: LabBcbpInput): string {
  const parsed = labBcbpInputSchema.safeParse(input);
  if (!parsed.success) throw new LabBcbpError("BCBP_FIELD_INVALID", parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  return encodeProfile(input, "LAB", "LAB");
}

export const ltmBcbpInputSchema = labBcbpInputSchema.extend({
  reservationLocator: z.string().regex(/^[A-Z0-9]{6}$/),
  operatingCarrier: z.string().regex(/^[A-Z0-9]{2,3}$/),
});
export type LtmBcbpInput = z.infer<typeof ltmBcbpInputSchema>;

/** Synthetic LTM issuance retains an explicit operating carrier and six-byte PNR. */
export function encodeLtmBcbp(input: LtmBcbpInput): string {
  const parsed = ltmBcbpInputSchema.safeParse(input);
  if (!parsed.success) throw new LabBcbpError("BCBP_FIELD_INVALID", parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  return encodeProfile(parsed.data, parsed.data.operatingCarrier, "LTM");
}

function encodeProfile(input: LabBcbpInput, carrier: string, issuer: "LAB" | "LTM"): string {
  const conditional = `>60B   ${input.issuanceDate[3]}${dayOfYear(input.issuanceDate)}B${issuer}2A${" ".repeat(41)}N${issuer}1:${input.issuanceReference}`;
  return [
    "M1", input.passengerName.padEnd(20, " "), "E",
    input.reservationLocator.padEnd(7, " "), input.departureAirport,
    input.arrivalAirport, carrier.padEnd(3, " "), input.flightNumber.padStart(4, "0").padEnd(5, " "),
    dayOfYear(input.flightDate), input.compartmentCode,
    input.seatNumber.padStart(4, "0"), input.checkInSequenceNumber.padStart(4, "0").padEnd(5, " "),
    "1", conditional.length.toString(16).toUpperCase().padStart(2, "0"), conditional,
  ].join("");
}

export interface LabBcbpPass {
  profile: typeof LAB_BCBP_PROFILE | typeof LTM_BCBP_PROFILE;
  rawPayload: string;
  version: 6;
  passengerName: string;
  reservationLocator: string;
  departureAirport: string;
  arrivalAirport: string;
  operatingCarrierDesignator: string;
  flightNumber: string;
  flightDayOfYear: number;
  compartmentCode: string;
  seatNumber: string;
  checkInSequenceNumber: string;
  passengerStatus: string;
  uniqueConditional: string;
  repeatedConditional: string;
  airlineUse: string;
  issuanceReference: string | null;
  issuanceYearDigit: number | null;
  issuanceDayOfYear: number | null;
}

/** Structural parsing only. No passenger match or operational authority. */
export function parseLabBcbp(rawPayload: string): LabBcbpPass {
  const malformed = (detail: string): never => { throw new LabBcbpError("BCBP_MALFORMED", detail); };
  if (typeof rawPayload !== "string" || !/^[\x20-\x7E]+$/.test(rawPayload)) malformed("Payload must retain decoded printable ASCII bytes without framing.");
  if (rawPayload[0] !== "M") throw new LabBcbpError("BCBP_UNSUPPORTED_FORMAT", "Only M-format is supported.");
  if (rawPayload[1] !== "1") throw new LabBcbpError("BCBP_UNSUPPORTED_LEGS", "Exactly one passenger and operating leg are supported.");
  if (rawPayload.length < 60) malformed("Mandatory fields are incomplete.");
  const hex = (position: number) => {
    const value = rawPayload.slice(position, position + 2);
    if (!/^[0-9A-F]{2}$/.test(value)) malformed("Conditional lengths must be two uppercase hexadecimal bytes.");
    return Number.parseInt(value, 16);
  };
  const conditionalLength = hex(58);
  const end = 60 + conditionalLength;
  if (rawPayload[end] === "^") throw new LabBcbpError("BCBP_UNSUPPORTED_SECURITY", "Security blocks and signatures are outside the profile.");
  if (rawPayload.length !== end) malformed("Conditional length does not match the exact payload.");
  if (conditionalLength < 6 || rawPayload[60] !== ">") malformed("A versioned conditional block is required.");
  if (rawPayload[61] !== "6") throw new LabBcbpError("BCBP_UNSUPPORTED_VERSION", "The measured M-format version is 6.");
  const uniqueLength = hex(62);
  if (uniqueLength !== 0 && uniqueLength !== 11) throw new LabBcbpError("BCBP_UNSUPPORTED_CONDITIONAL", "Unique fields must use the measured 0 or 11 byte form.");
  const repeatedPosition = 64 + uniqueLength;
  if (repeatedPosition + 2 > end) malformed("Unique fields exceed the declared conditional block.");
  const repeatedLength = hex(repeatedPosition);
  if (repeatedLength !== 0 && repeatedLength !== 42) throw new LabBcbpError("BCBP_UNSUPPORTED_CONDITIONAL", "Repeated fields must use the measured 0 or 42 byte form.");
  if (repeatedPosition + 2 + repeatedLength > end) malformed("Repeated fields exceed the declared conditional block.");
  const uniqueConditional = rawPayload.slice(64, repeatedPosition);
  const repeatedConditional = rawPayload.slice(repeatedPosition + 2, repeatedPosition + 2 + repeatedLength);
  const airlineUse = rawPayload.slice(repeatedPosition + 2 + repeatedLength, end);
  if (!((uniqueLength === 0 && repeatedLength === 0 && airlineUse.length === 0) || (uniqueLength === 11 && repeatedLength === 42))) throw new LabBcbpError("BCBP_UNSUPPORTED_CONDITIONAL", "Only the measured minimal or full 11/42 conditional forms are supported.");
  let issuanceReference: string | null = null;
  if (airlineUse.startsWith("LAB1:") || airlineUse.startsWith("LTM1:")) {
    if (!/^(LAB|LTM)1:[A-F0-9]{32}$/.test(airlineUse)) malformed("The synthetic issuance reference must retain all 32 uppercase hexadecimal bytes.");
    issuanceReference = airlineUse.slice(5);
  }
  const field = (start: number, length: number, pattern: RegExp, label: string) => {
    const value = rawPayload.slice(start, start + length);
    if (!pattern.test(value)) malformed(`${label} has invalid bytes or padding.`);
    return value;
  };
  const flightDay = Number(field(44, 3, /^\d{3}$/, "Flight date"));
  if (flightDay < 1 || flightDay > 366) malformed("Flight day must be 001–366; the dated flight supplies its year.");
  let issuanceYearDigit: number | null = null;
  let issuanceDayOfYear: number | null = null;
  if (uniqueLength === 11) {
    const value = uniqueConditional.slice(3, 7);
    if (!/^\d{4}$/.test(value)) malformed("Issuance date must be its final year digit and three day-of-year digits.");
    issuanceYearDigit = Number(value[0]);
    issuanceDayOfYear = Number(value.slice(1));
    if (issuanceDayOfYear < 1 || issuanceDayOfYear > 366) malformed("Issuance day must be 001–366.");
  }
  if (airlineUse.startsWith("LTM1:") && (!/^[A-Z0-9]{6} $/.test(rawPayload.slice(23, 30)) || uniqueConditional.slice(8, 11) !== "LTM")) malformed("LTM issuance must retain its six-character locator and declared issuing carrier.");
  if (rawPayload[22] !== "E") throw new LabBcbpError("BCBP_UNSUPPORTED_TICKET", "Only electronic-ticket indicator E is supported.");
  return {
    profile: airlineUse.startsWith("LTM1:") ? LTM_BCBP_PROFILE : LAB_BCBP_PROFILE, rawPayload, version: 6,
    passengerName: field(2, 20, /^[A-Z0-9 /'-]+$/, "Passenger name"),
    reservationLocator: field(23, 7, /^[A-Z0-9]+ *$/, "Reservation locator"),
    departureAirport: field(30, 3, /^[A-Z]{3}$/, "Departure airport"),
    arrivalAirport: field(33, 3, /^[A-Z]{3}$/, "Arrival airport"),
    operatingCarrierDesignator: field(36, 3, /^[A-Z0-9]{2}[A-Z0-9 ]$/, "Operating carrier"),
    flightNumber: field(39, 5, /^\d{4}[\d ]$/, "Flight number"),
    flightDayOfYear: flightDay,
    compartmentCode: field(47, 1, /^[A-Z]$/, "Compartment"),
    seatNumber: field(48, 4, /^\d{3}[A-Z]$/, "Seat number"),
    checkInSequenceNumber: field(52, 5, /^\d{4}[\d ]$/, "Check-in sequence"),
    passengerStatus: field(57, 1, /^[0-9A-Z]$/, "Passenger status"),
    uniqueConditional, repeatedConditional, airlineUse,
    issuanceReference, issuanceYearDigit, issuanceDayOfYear,
  };
}

function resolveDate(candidates: readonly string[], matches: (date: string) => boolean): string {
  const dates = [...new Set(candidates)];
  for (const date of dates) if (!dateSchema.safeParse(date).success) throw new LabBcbpError("BCBP_DATE_INVALID", "Reference dates must be exact valid calendar dates.");
  const found = dates.filter(matches);
  if (found.length === 0) throw new LabBcbpError("BCBP_DATE_NOT_FOUND", "No original dated candidate matches the encoded day and year information.");
  if (found.length !== 1) throw new LabBcbpError("BCBP_DATE_AMBIGUOUS", "More than one original dated candidate matches; the year cannot be guessed.");
  return found[0]!;
}

/** Resolve the day within the authorized dated flight's origin-date convention. */
export function resolveLabBcbpFlightDate(pass: LabBcbpPass, originDates: readonly string[]): string {
  return resolveDate(originDates, date => Number(dayOfYear(date)) === pass.flightDayOfYear);
}

/** Resolve the abbreviated issuance date only against saved original facts. */
export function resolveLabBcbpIssuanceDate(pass: LabBcbpPass, issuanceDates: readonly string[]): string {
  if (pass.issuanceYearDigit === null || pass.issuanceDayOfYear === null) throw new LabBcbpError("BCBP_DATE_UNAVAILABLE", "This supported external form contains no issuance date.");
  return resolveDate(issuanceDates, date => Number(date[3]) === pass.issuanceYearDigit && Number(dayOfYear(date)) === pass.issuanceDayOfYear);
}
