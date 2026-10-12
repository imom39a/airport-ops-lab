import type { RuntimeTelemetry } from "./runtime-telemetry.js";
import { encodeNativeBoardingDocument } from "@airline/domain";
import { randomUUID } from 'node:crypto';
import type { ClientAttribution } from '../../../packages/contracts/src/operational-attribution.js';
import { nativeOperatingCarrier, LAB_BCBP_PROFILE, LTM_BCBP_PROFILE, parseLabBcbp, resolveLabBcbpFlightDate, resolveLabBcbpIssuanceDate, LabBcbpError, type Role, type Flight, type Snapshot, type OperationalState, type Receipt, type CommandEnvelope } from '@airline/contracts';
import { scannerGateEnrollmentSchema as gateInput, scannerPairingInputSchema as pairingInput,
  scannerArmSchema as armInput, scannerPauseSchema as contextInput,
  scannerScanFrameSchema as scanFrame, scannerRecoverySchema,
  scannerFaultSchema,
  type ScannerState, type ScannerPairing, type ScannerAttempt, type IssuedPass } from '@airline/contracts/scanner';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { currentReadiness } from '@airline/domain';
import { Store } from './store.js';
import { canonical, digest, HttpError, opaque } from './auth.js';
import type { ScannerPhase } from './scanner-phase.js';
import { renderLabPdf417 } from '@airline/contracts/pdf417';
import { credentialReferenceSchema, type CredentialAuthority, type CredentialReference } from './credential-authority.js';

export interface ScannerNamingContext { associationId?: string; captureReference?: string; browserReferenceId?: string; requiredAssociationId?: string }
interface ScannerAccess { role: Role; tenantId: string; workspaceId: string }
interface SavedCredential { actor_id: string; session_hash: string; credential_realm: CredentialReference['realm'] }
interface GateRow {
  id: string; run_id: string; actor_id: string; session_hash: string;
  credential_realm: CredentialReference['realm'];
  tenant_id: string; workspace_id: string; workstation_id: string;
  reader_id: string; instance_id: string; token_hash: string; revoked: number; arm_version: number;
}
interface PairingRow {
  id: string; gate_context_id: string; run_id: string; actor_id: string;
  tenant_id: string; workspace_id: string; workstation_id: string; reader_id: string;
  reader_binding_revision: number; flight_leg_id: string; flight: string;
  token_hash: string; revoked: number; arm_id: string | null; created: number; lose_reply: number;
}
interface Peer { socket: WebSocket; credential: CredentialAuthority; revalidate: () => Promise<unknown>; alive: boolean }
interface AttemptRow extends SavedCredential { run_id: string; scan_id: string; pairing_id: string; record: string; operation_envelope: string | null; terminal: number; hide_reply: number }
interface IssuanceRow { reference: string; run_id: string; document_id: string; document_revision: number; token: string; facts: string; encoding_error: string | null }

function matchesPresentation(scan: ScannerAttempt, pairingId: string, presentation: Pick<ScannerAttempt, 'armId' | 'rawPayload'>) {
  return scan.pairingId === pairingId && scan.armId === presentation.armId && scan.rawPayload === presentation.rawPayload;
}

/** Device ingress owns its recoverable records. The operational authority owns boarding. */
export class ScannerRuntime {
  private processing = new Map<string, Promise<ScannerAttempt>>();
  private gates = new Map<string, Peer>();
  private emulators = new Map<string, Peer>();
  private sockets = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: false });
  private heartbeat: ReturnType<typeof setInterval>;
  private authorizationTimer: ReturnType<typeof setInterval>;
  private closed = false;
  constructor(private store: Store, private options: {
    now: () => number;
    authorize: (runId: string, credential: CredentialAuthority, operate: boolean) => ScannerAccess;
    admit: (runId: string, credential: CredentialAuthority) => Promise<() => Promise<unknown>>;
    restore: (reference: CredentialReference) => CredentialAuthority;
    snapshot: (runId: string) => Snapshot;
    authorizeFlight?: (runId: string, credential: CredentialAuthority, flightLegId: string) => void;
    retainedSnapshot?: (runId: string, credential: CredentialAuthority, flightLegId: string) => Snapshot;
    execute: (runId: string, credential: CredentialAuthority, command: CommandEnvelope, clientAttribution: ClientAttribution | null, revalidate: () => Promise<unknown>) => Promise<Receipt>;
    admitClient?: (runId: string, credential: CredentialAuthority, context: ScannerNamingContext) => ClientAttribution | null;
    lookup: (runId: string, actorId: string, operationId: string) => Receipt | undefined;
    effectsAllowed?: (runId: string) => boolean;
    phase: (phase: ScannerPhase, scanId: string) => Promise<void>;
  }) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS scanner_gates(
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        actor_id TEXT NOT NULL, session_hash TEXT NOT NULL, tenant_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL, workstation_id TEXT NOT NULL, reader_id TEXT NOT NULL,
        instance_id TEXT NOT NULL, token_hash TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS scanner_active_gate ON scanner_gates(run_id,workstation_id) WHERE revoked=0;
      CREATE TABLE IF NOT EXISTS scanner_pairings(
        id TEXT PRIMARY KEY, gate_context_id TEXT NOT NULL REFERENCES scanner_gates(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, actor_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, workstation_id TEXT NOT NULL,
        reader_id TEXT NOT NULL, reader_binding_revision INTEGER NOT NULL,
        flight_leg_id TEXT NOT NULL, flight TEXT NOT NULL, token_hash TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0, arm_id TEXT, created INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS scanner_active_pairing ON scanner_pairings(run_id,workstation_id,reader_id) WHERE revoked=0;
      CREATE TABLE IF NOT EXISTS scanner_attempts(
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, actor_id TEXT NOT NULL,
        scan_id TEXT NOT NULL, pairing_id TEXT NOT NULL REFERENCES scanner_pairings(id) ON DELETE CASCADE,
        session_hash TEXT NOT NULL, record TEXT NOT NULL, operation_envelope TEXT,
        terminal INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
        PRIMARY KEY(run_id,actor_id,scan_id));
      CREATE TABLE IF NOT EXISTS scanner_slots(
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, reader_id TEXT NOT NULL,
        actor_id TEXT NOT NULL, scan_id TEXT NOT NULL, PRIMARY KEY(run_id,reader_id),
        FOREIGN KEY(run_id,actor_id,scan_id) REFERENCES scanner_attempts(run_id,actor_id,scan_id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS scanner_issuances(
        reference TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL, document_revision INTEGER NOT NULL, token TEXT NOT NULL,
        facts TEXT NOT NULL, encoding_error TEXT, UNIQUE(run_id,document_id,document_revision));
      CREATE TABLE IF NOT EXISTS scanner_client_contexts(arm_id TEXT PRIMARY KEY,pairing_id TEXT NOT NULL REFERENCES scanner_pairings(id) ON DELETE CASCADE,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS scanner_fences(
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, actor_id TEXT NOT NULL,
        scan_id TEXT NOT NULL, request TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY(run_id,actor_id,scan_id));
    `);
    for (const [table, column] of [['scanner_pairings', 'lose_reply'], ['scanner_attempts', 'hide_reply'], ['scanner_gates', 'arm_version']]) {
      if (!store.all(`PRAGMA table_info(${table})`).some(row => row.name === column)) store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    }
    // The existing session_hash stores the exact admitted credential id. Old rows
    // keep that saved legacy id; never fill it from another current actor device.
    for (const table of ['scanner_gates', 'scanner_attempts']) {
      if (!store.all(`PRAGMA table_info(${table})`).some(row => row.name === 'credential_realm'))
        store.db.exec(`ALTER TABLE ${table} ADD COLUMN credential_realm TEXT NOT NULL DEFAULT 'legacy'`);
    }
    // Presence and pairing are process local permissions. Restart never revives them.
    store.run('UPDATE scanner_gates SET revoked=1 WHERE revoked=0');
    store.run('UPDATE scanner_pairings SET revoked=1,arm_id=NULL WHERE revoked=0');
    for (const run of store.all('SELECT id FROM runs')) {
      if (options.effectsAllowed?.(run.id) === false) continue;
      const snapshot = options.snapshot(run.id);
      this.captureIssuances(run.id, snapshot.state, snapshot.clock.simulationTime);
    }
    const testInterval = Number(process.env.OPS_SCANNER_TEST_HEARTBEAT_MS);
    const heartbeatMs = process.env.NODE_ENV === 'test' && Number.isInteger(testInterval) && testInterval >= 10 && testInterval <= 15000 ? testInterval : 15000;
    this.heartbeat = setInterval(() => {
      for (const [id, peer] of [...this.gates, ...this.emulators]) {
        if (!peer.alive) {
          if (this.gates.get(id) === peer) {
            this.gates.delete(id);
            this.pauseGate(id);
            this.broadcast(id);
          } else this.emulators.delete(id);
          peer.socket.terminate();
        } else { peer.alive = false; peer.socket.ping(); }
      }
    }, heartbeatMs);
    this.heartbeat.unref();
    this.authorizationTimer = setInterval(() => this.revalidate(), 1000);
    this.authorizationTimer.unref();
  }
  /** Called inside the authority's state transaction; later facts cannot rewrite an issuance. */
  captureIssuances(runId: string, state: OperationalState, simulationTime: string) {
    for (const document of state.boardingDocuments) {
      if (this.store.get('SELECT 1 FROM scanner_issuances WHERE run_id=? AND document_id=? AND document_revision=?', runId, document.id, document.revision)) continue;
      const leg = state.passengerLegs.find(p => p.id === document.passengerLegId),
        passenger = state.passengers.find(p => p.id === leg?.passengerId),
        flight = state.flights.find(f => f.id === leg?.flightLegId),
        reservation = state.reservations.find(r => r.id === passenger?.reservationId);
      if (!leg || !passenger || !flight || !reservation) continue;
      const issuedReference = randomUUID().replaceAll('-', '').toUpperCase();
      const operatingCarrier = nativeOperatingCarrier(flight);
      const profile = operatingCarrier === "LAB" ? LAB_BCBP_PROFILE : LTM_BCBP_PROFILE;
      const facts = { issuedReference, profile, runId,
        passengerLegId: leg.id, documentId: document.id, documentRevision: document.revision,
        passenger: { id: passenger.id, givenName: passenger.givenName, familyName: passenger.familyName },
        reservationLocator: reservation.locator, flight, seat: document.seat,
        issuedAt: simulationTime, rawPayload: '' };
      let encodingError: string | null = null;
      try {
        facts.rawPayload = encodeNativeBoardingDocument(state, document, simulationTime, issuedReference).rawPayload;
      } catch (error) {
        if (!(error instanceof LabBcbpError)) throw error;
        encodingError = JSON.stringify({ code: error.code, message: error.message });
      }
      this.store.run('INSERT INTO scanner_issuances VALUES(?,?,?,?,?,?,?)', issuedReference, runId, document.id, document.revision, document.token, JSON.stringify(facts), encodingError);
    }
  }
  private issued(row: IssuanceRow): IssuedPass {
    if (row.encoding_error) {
      const error = JSON.parse(row.encoding_error);
      throw new HttpError(422, error.code, error.message);
    }
    return JSON.parse(row.facts) as IssuedPass;
  }
  private currentPass(runId: string, passengerLegId: string, snapshot = this.options.snapshot(runId)) {
    const document = snapshot.state.boardingDocuments.find(d => d.passengerLegId === passengerLegId);
    if (!document) throw new HttpError(422, 'PASS_NOT_ISSUED', 'No pass has been issued for this passenger.');
    return this.store.get<IssuanceRow>('SELECT * FROM scanner_issuances WHERE run_id=? AND document_id=? AND document_revision=?', runId, document.id, document.revision)!;
  }
  private async renderedPass(issued: IssuedPass): Promise<IssuedPass> {
    try {
      const png = await renderLabPdf417(issued.rawPayload);
      return { ...issued, barcode: { symbology: 'PDF417', mediaType: 'image/png', dataUrl: `data:image/png;base64,${png.toString('base64')}` } };
    } catch {
      throw new HttpError(500, 'BARCODE_RENDER_FAILED', 'The issued payload could not be rendered as PDF417.');
    }
  }
  private gate(runId: string, credential: CredentialAuthority, id: string) {
    this.options.authorize(runId, credential, false);
    const row = this.store.get<GateRow>('SELECT * FROM scanner_gates WHERE id=? AND run_id=? AND actor_id=?', id, runId, credential.reference.actorId);
    if (!row || row.credential_realm !== credential.reference.realm) throw new HttpError(404, 'GATE_CONTEXT_NOT_FOUND', 'This Gate context is not available.');
    return row;
  }
  private savedCredential(row: SavedCredential): CredentialReference {
    return credentialReferenceSchema.parse({ realm: row.credential_realm, actorId: row.actor_id, id: row.session_hash });
  }
  private currentDevice(row: SavedCredential, credential: CredentialAuthority) {
    credential.current();
    const saved = this.savedCredential(row), current = credential.reference;
    if (saved.realm !== current.realm || saved.actorId !== current.actorId || saved.id !== current.id)
      throw new HttpError(403, 'SCANNER_GRANT_REJECTED', 'Enroll a fresh Gate page on this exact device credential.');
  }
  private pairing(runId: string, credential: CredentialAuthority, id: string) {
    this.options.authorize(runId, credential, false);
    const row = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=? AND run_id=? AND actor_id=?', id, runId, credential.reference.actorId);
    if (!row) throw new HttpError(404, 'PAIRING_NOT_FOUND', 'This reader pairing is not available.');
    this.gate(runId, credential, row.gate_context_id);
    this.options.authorizeFlight?.(runId,credential,row.flight_leg_id);
    return row;
  }
  private publicPairing(row: PairingRow): ScannerPairing {
    return { id: row.id, gateContextId: row.gate_context_id, runId: row.run_id,
      tenantId: row.tenant_id, workspaceId: row.workspace_id, actorId: row.actor_id,
      workstationId: row.workstation_id, readerId: row.reader_id,
      readerBindingRevision: row.reader_binding_revision, flightLegId: row.flight_leg_id,
      flight: JSON.parse(row.flight) as Flight, status: row.revoked ? 'revoked' : 'active',
      createdAt: new Date(row.created).toISOString() };
  }
  private state(row: GateRow, selected?: PairingRow, credential?: CredentialAuthority): ScannerState {
    const pairing = selected ?? this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE gate_context_id=? ORDER BY revoked ASC,created DESC,id DESC LIMIT 1', row.id);
    if(pairing)this.options.authorizeFlight?.(row.run_id,credential??this.options.restore(this.savedCredential(row)),pairing.flight_leg_id);
    const gateOnline = this.gates.has(row.id), emulatorOnline = !!pairing && this.emulators.has(pairing.id);
    const slot = this.store.get('SELECT scan_id FROM scanner_slots WHERE run_id=? AND reader_id=?', row.run_id, row.reader_id);
    let reason = row.revoked ? 'GATE_CONTEXT_REVOKED' : pairing?.revoked ? 'PAIRING_REVOKED' : !gateOnline ? 'GATE_DISCONNECTED' : !pairing ? 'PAIRING_REQUIRED' : !emulatorOnline ? 'EMULATOR_DISCONNECTED' : !pairing.arm_id ? 'ARM_REQUIRED' : slot ? 'READER_SCAN_UNRESOLVED' : null;
    return { gateContextId: row.id, pairing: pairing ? this.publicPairing(pairing) : null, armVersion: row.arm_version,
      gateOnline, emulatorOnline, armed: !!pairing?.arm_id && !row.revoked && !pairing.revoked,
      armId: pairing?.arm_id ?? null, canScan: reason === null,
      unresolvedScanId: slot?.scan_id ?? null, reason };
  }
  private send(socket: WebSocket, value: unknown) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
  }
  private publishTo(peer: Peer, runId: string, message: () => unknown) {
    void peer.revalidate().then(() => {
      if (this.closed) return;
      this.options.authorize(runId, peer.credential, false);
      this.send(peer.socket, message());
    }).catch(() => peer.socket.terminate());
  }
  revalidate() {
    if (this.closed) return;
    for (const [id, peer] of this.gates) {
      void peer.revalidate().then(() => {
        if (this.closed || this.gates.get(id) !== peer) return;
        const gate = this.store.get<GateRow>('SELECT * FROM scanner_gates WHERE id=?', id);
        if (!gate || gate.revoked) throw new Error('Gate context ended.');
        this.currentDevice(gate, peer.credential);
        this.options.authorize(gate.run_id, peer.credential, true);
      }).catch(() => {
        if (!this.closed && this.gates.get(id) === peer) {
          const gate = this.store.get<GateRow>('SELECT * FROM scanner_gates WHERE id=?', id);
          if (gate && !gate.revoked) this.store.transaction(() => this.revokeGate(id));
        }
        peer.socket.terminate();
      });
    }
    for (const [id, peer] of this.emulators) {
      void peer.revalidate().then(() => {
        if (this.closed || this.emulators.get(id) !== peer) return;
        const pairing = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=?', id);
        if (!pairing || pairing.revoked) throw new Error('Pairing ended.');
        this.options.authorize(pairing.run_id, peer.credential, true);
      }).catch(() => peer.socket.terminate());
    }
  }
  revokeCredential(reference: CredentialReference) {
    this.store.transaction(() => {
      for (const gate of this.store.all<GateRow>('SELECT * FROM scanner_gates WHERE credential_realm=? AND session_hash=? AND actor_id=? AND revoked=0', reference.realm, reference.id, reference.actorId)) this.revokeGate(gate.id);
      this.store.afterCommit(() => this.revalidate());
    });
  }
  onRunCommit(runId: string) {
    if (this.closed) return;
    const snapshot = this.options.snapshot(runId);
    this.store.transaction(() => {
      for (const gate of this.store.all<GateRow>('SELECT * FROM scanner_gates WHERE run_id=? AND revoked=0', runId)) {
        if (snapshot.run.status !== 'active') { this.revokeGate(gate.id); continue; }
        for (const pairing of this.store.all<PairingRow>('SELECT * FROM scanner_pairings WHERE gate_context_id=? AND revoked=0 AND arm_id IS NOT NULL', gate.id)) {
          const flight = snapshot.state.flights.find(f => f.id === pairing.flight_leg_id), reader = snapshot.state.devices.find(d => d.id === pairing.reader_id);
          if (!flight || reader?.bindingRevision !== pairing.reader_binding_revision || reader.state !== 'online' || !currentReadiness(snapshot.state, flight, pairing.workstation_id, pairing.reader_id))
            this.pauseGate(gate.id);
        }
        this.store.afterCommit(() => this.broadcast(gate.id));
      }
    });
    this.revalidate();
    for (const gate of this.store.all<GateRow>('SELECT * FROM scanner_gates WHERE run_id=?', runId)) {
      const peer = this.gates.get(gate.id);
      if (peer) this.publishTo(peer, runId, () => ({ type: 'roster-changed' }));
    }
    for (const pairing of this.store.all<PairingRow>('SELECT * FROM scanner_pairings WHERE run_id=?', runId)) {
      const peer = this.emulators.get(pairing.id);
      if (peer) this.publishTo(peer, runId, () => ({ type: 'roster-changed' }));
    }
  }
  private broadcast(contextId: string) {
    const gate = this.store.get<GateRow>('SELECT * FROM scanner_gates WHERE id=?', contextId);
    if (!gate) return;
    const presence = this.gates.get(contextId);
    if (presence) this.publishTo(presence, gate.run_id, () => ({ type: 'state', state: this.state(this.store.get<GateRow>('SELECT * FROM scanner_gates WHERE id=?', gate.id)!) }));
    for (const pairing of this.store.all<PairingRow>('SELECT * FROM scanner_pairings WHERE gate_context_id=?', contextId)) {
      const emulator = this.emulators.get(pairing.id);
      if (emulator) this.publishTo(emulator, gate.run_id, () => ({ type: 'state', state: this.state(this.store.get<GateRow>('SELECT * FROM scanner_gates WHERE id=?', gate.id)!, this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=?', pairing.id)) }));
    }
  }
  private revokeGate(id: string) {
    this.store.run('UPDATE scanner_gates SET revoked=1 WHERE id=?', id);
    this.store.run('UPDATE scanner_pairings SET revoked=1,arm_id=NULL WHERE gate_context_id=?', id);
    this.store.afterCommit(() => this.broadcast(id));
  }
  private pauseGate(id: string) {
    this.store.transaction(() => {
      this.store.run('UPDATE scanner_gates SET arm_version=arm_version+1 WHERE id=?', id);
      this.store.run('UPDATE scanner_pairings SET arm_id=NULL WHERE gate_context_id=?', id);
    });
  }
  private authorizeAttempt(credential: CredentialAuthority, scan: ScannerAttempt) {
    this.options.authorizeFlight?.(scan.runId, credential, scan.flightLegId);
    let issued = scan.issuedPass;
    if (!issued) {
      try {
        const reference = parseLabBcbp(scan.rawPayload).issuanceReference;
        const row = reference ? this.store.get<IssuanceRow>('SELECT * FROM scanner_issuances WHERE run_id=? AND reference=?', scan.runId, reference) : undefined;
        if (row) issued = this.issued(row);
      } catch (error) {
        if (!(error instanceof LabBcbpError)) throw error;
      }
    }
    if (issued) this.options.authorizeFlight?.(scan.runId, credential, issued.flight.id);
  }
  private notifyAttempt(scan: ScannerAttempt) {
    const pairing = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=?', scan.pairingId);
    if (!pairing) return;
    const sockets = [this.gates.get(pairing.gate_context_id), this.emulators.get(pairing.id)];
    const message = { type: 'scan', scan: structuredClone(scan) };
    for (const peer of sockets) if (peer) this.publishTo(peer, scan.runId, () => {this.authorizeAttempt(peer.credential,scan);return message;});
  }
  private saveAttempt(scan: ScannerAttempt, terminal = false, notify = true) {
    this.store.transaction(() => {
      this.store.run('UPDATE scanner_attempts SET record=?,terminal=? WHERE run_id=? AND actor_id=? AND scan_id=?', JSON.stringify(scan), terminal ? 1 : 0, scan.runId, scan.actorId, scan.scanId);
      if (terminal) this.store.run('DELETE FROM scanner_slots WHERE run_id=? AND actor_id=? AND scan_id=?', scan.runId, scan.actorId, scan.scanId);
    });
    if (notify) this.notifyAttempt(scan);
    const pairing = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=?', scan.pairingId);
    if (pairing) this.broadcast(pairing.gate_context_id);
    return scan;
  }
  private finalizeReceipt(scan: ScannerAttempt, receipt: Receipt) {
    scan.receipt = receipt;
    if (receipt.outcome.status === 'committed') { scan.status = 'boarded'; scan.error = null; }
    else if (receipt.outcome.status === 'rejected') { scan.status = 'rejected'; scan.error = { code: receipt.outcome.code, message: receipt.outcome.message }; }
    else { scan.status = 'outcome-unknown'; scan.error = null; }
    return this.saveAttempt(scan, receipt.outcome.status !== 'pending');
  }
  private process(runId: string, actorId: string, scanId: string, recovering = false) {
    const key = canonical([runId, actorId, scanId]);
    const existing = this.processing.get(key); if (existing) return existing;
    const task = Promise.resolve().then(async () => {
      const row = this.store.get<AttemptRow>('SELECT * FROM scanner_attempts WHERE run_id=? AND actor_id=? AND scan_id=?', runId, actorId, scanId);
      if (!row) throw new HttpError(404, 'SCAN_NOT_FOUND', 'This presentation has no admission.');
      const scan = JSON.parse(row.record) as ScannerAttempt;
      if (row.terminal) return scan;
      if (this.options.effectsAllowed?.(runId) === false) {
        const envelope = row.operation_envelope ? JSON.parse(row.operation_envelope) as CommandEnvelope : undefined;
        const receipt = envelope ? this.options.lookup(runId, actorId, envelope.operationId) : undefined;
        return receipt ? this.finalizeReceipt(scan, receipt) : scan;
      }
      scan.status = 'validating'; this.saveAttempt(scan);
      let dispatchStarted = false;
      try {
        let envelope = row.operation_envelope ? JSON.parse(row.operation_envelope) as CommandEnvelope : null;
        let receipt = envelope ? this.options.lookup(runId, actorId, envelope.operationId) : undefined;
        // A visible original receipt needs no new dispatch or revival of its old device.
        if (receipt) return this.finalizeReceipt(scan, receipt);
        const credential = this.options.restore(this.savedCredential(row));
        const revalidate = await this.options.admit(runId, credential);
        await revalidate();
        this.options.authorize(runId, credential, false);
        if (!envelope) {
          const parsed = parseLabBcbp(scan.rawPayload);
          const issuance = parsed.issuanceReference ? this.store.get<IssuanceRow>('SELECT * FROM scanner_issuances WHERE reference=? AND run_id=?', parsed.issuanceReference, runId) : undefined;
          if (!issuance) throw new HttpError(422, 'UNKNOWN_ISSUED_PASS', 'This barcode has no registered issuance in its original run.');
          const issued = this.issued(issuance);
          if (issued.rawPayload !== scan.rawPayload) throw new HttpError(422, 'ISSUED_PAYLOAD_MISMATCH', 'This presentation differs from the original issued barcode.');
          resolveLabBcbpFlightDate(parsed, [issued.flight.originDate]);
          resolveLabBcbpIssuanceDate(parsed, [issued.issuedAt.slice(0, 10)]);
          const current = this.options.snapshot(runId).state.passengerLegs.find(p => p.id === issued.passengerLegId);
          if (!current) throw new HttpError(422, 'PASSENGER_LEG_NOT_FOUND', 'The original passenger leg is not retained.');
          envelope = { operationId: randomUUID(), command: 'boardPassenger', workstationId: scan.workstationId,
            expected: { passengerLegRevision: current.revision, documentRevision: issued.documentRevision, readerBindingRevision: scan.readerBindingRevision },
            payload: { flightLegId: scan.flightLegId, readerId: scan.readerId, token: issuance.token } };
          scan.issuedPass = issued; scan.operationId = envelope.operationId;
          this.store.transaction(() => {
            this.store.run('UPDATE scanner_attempts SET record=?,operation_envelope=? WHERE run_id=? AND actor_id=? AND scan_id=?', JSON.stringify(scan), canonical(envelope), runId, actorId, scanId);
          });
          this.notifyAttempt(scan);
        }
        if (!receipt) {
          await this.options.phase('before-command-dispatch', scanId);
          this.options.authorize(runId, credential, true);
          await revalidate();
          this.options.authorize(runId, credential, true);
          dispatchStarted = true;
          receipt = await this.options.execute(runId, credential, envelope, scan.clientAttribution ?? null, revalidate);
          if (receipt.outcome.status === 'committed') await this.options.phase('after-command-commit', scanId);
        }
        if (receipt.outcome.status === 'committed' && dispatchStarted && !recovering && !row.hide_reply) {
          const hide = this.store.transaction(() => {
            const pairing = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=?', scan.pairingId);
            if (!pairing?.lose_reply) return false;
            this.store.run('UPDATE scanner_pairings SET lose_reply=0 WHERE id=?', pairing.id);
            this.store.run('UPDATE scanner_attempts SET hide_reply=1 WHERE run_id=? AND actor_id=? AND scan_id=?', runId, actorId, scanId);
            return true;
          });
          if (hide) {
            scan.status = 'outcome-unknown'; scan.receipt = null; scan.error = null;
            this.saveAttempt(scan, false, false);
            this.emulators.get(scan.pairingId)?.socket.terminate();
            return scan;
          }
        }
        return this.finalizeReceipt(scan, receipt);
      } catch (error) {
        // A command may have committed before its caller failed. Its exact receipt
        // is the only proof of an effect; the roster is not a scanner result.
        if (scan.operationId) {
          const receipt = this.options.lookup(runId, actorId, scan.operationId);
          if (receipt) {
            return this.finalizeReceipt(scan, receipt);
          }
        }
        const definiteNoEffect = error instanceof HttpError && ['SESSION_REQUIRED', 'PRODUCT_SESSION_REQUIRED', 'FORBIDDEN', 'RUN_REPLACED', 'WORKSTATION_REQUIRED', 'TENANT_SCOPE_REQUIRED', 'WORKSPACE_SCOPE_REQUIRED', 'OPERATIONAL_SCOPE_REQUIRED', 'RUN_SCOPE_REQUIRED', 'RUN_EXPIRED', 'MODULE_ACCESS_DENIED', 'MODULE_UNAVAILABLE', 'MODULE_WITHDRAWN', 'VIEW_REPLACEMENT_REQUIRED'].includes(error.code);
        if (dispatchStarted && !definiteNoEffect) {
          scan.status = 'outcome-unknown'; scan.receipt = null; scan.error = null;
          return this.saveAttempt(scan);
        }
        scan.status = 'rejected';
        scan.error = { code: error instanceof HttpError || error instanceof LabBcbpError ? error.code : 'SCAN_VALIDATION_FAILED', message: error instanceof Error ? error.message : 'This presentation could not be validated.' };
        return this.saveAttempt(scan, true);
      }
    }).finally(() => { this.processing.delete(key); });
    this.processing.set(key, task); return task;
  }
  private admit(runId: string, credential: CredentialAuthority, pairingId: string, input: unknown) {
    const frame = scanFrame.parse(input);
    return this.store.transaction(() => {
      this.options.authorize(runId, credential, false);
      const previous = this.store.get<AttemptRow>('SELECT * FROM scanner_attempts WHERE run_id=? AND actor_id=? AND scan_id=?', runId, credential.reference.actorId, frame.scanId);
      if (previous) {
        const scan = JSON.parse(previous.record) as ScannerAttempt;
        if (previous.credential_realm !== credential.reference.realm || !matchesPresentation(scan, pairingId, frame))
          throw new HttpError(409, 'SCAN_ID_REUSED', 'This scan identity retains its original payload and reader context.');
        return scan;
      }
      if (this.store.get('SELECT 1 FROM scanner_fences WHERE run_id=? AND actor_id=? AND scan_id=?', runId, credential.reference.actorId, frame.scanId))
        throw new HttpError(409, 'SCAN_ADMISSION_FENCED', 'This presentation was proven not received and cannot be admitted later.');
      this.options.authorize(runId, credential, true);
      const pairing = this.pairing(runId, credential, pairingId), gate = this.gate(runId, credential, pairing.gate_context_id);
      this.currentDevice(gate, credential);
      const state = this.state(gate, pairing, credential);
      if (!state.canScan || pairing.arm_id !== frame.armId)
        throw new HttpError(409, state.reason ?? 'ARM_CONTEXT_REVOKED', 'Keep the original paired Gate context armed before scanning.');
      const captured = this.store.get('SELECT value FROM scanner_client_contexts WHERE arm_id=? AND pairing_id=?', frame.armId, pairing.id);
      const clientAttribution = this.options.admitClient?.(runId, credential, captured ? JSON.parse(captured.value) : {}) ?? null;
      if (clientAttribution && clientAttribution.station !== this.options.snapshot(runId).state.workstations.find(ws => ws.id === pairing.workstation_id)?.station)
        throw new HttpError(409, 'CLIENT_STATION_CHANGED', 'Arm an operating reader at the current client station.');
      const scan: ScannerAttempt = { ...(clientAttribution ? { clientAttribution } : {}), scanId: frame.scanId, pairingId, armId: frame.armId, runId,
        tenantId: pairing.tenant_id, workspaceId: pairing.workspace_id, actorId: credential.reference.actorId,
        workstationId: pairing.workstation_id, readerId: pairing.reader_id,
        flightLegId: pairing.flight_leg_id, readerBindingRevision: pairing.reader_binding_revision,
        rawPayload: frame.rawPayload, admittedAt: new Date(this.options.now()).toISOString(),
        status: 'received', issuedPass: null, operationId: null, receipt: null, error: null };
      this.store.run('INSERT INTO scanner_attempts(run_id,actor_id,scan_id,pairing_id,session_hash,credential_realm,record,operation_envelope,terminal,created) VALUES(?,?,?,?,?,?,?,NULL,0,?)', runId, credential.reference.actorId, frame.scanId, pairingId, credential.reference.id, credential.reference.realm, JSON.stringify(scan), this.options.now());
      this.store.run('INSERT INTO scanner_slots VALUES(?,?,?,?)', runId, pairing.reader_id, credential.reference.actorId, frame.scanId);
      this.store.afterCommit(() => this.broadcast(gate.id));
      return scan;
    });
  }
  attach(server: Server, origin: string, auth: (req: IncomingMessage, realm: CredentialReference['realm']) => Promise<CredentialAuthority>, telemetry?: RuntimeTelemetry) {
    server.on('upgrade', async (req, socket: Duplex, head) => {
      const finishUpgrade = telemetry?.begin('pendingUpgrades');
      // Rejected upgrades still own a raw socket until the peer closes it.
      const transportError = (error: Error) => {
        if (telemetry) telemetry.emit('request-handler-failed', {});
        else console.error('Scanner upgrade transport failed', error);
        socket.destroy();
      };
      socket.once('error', transportError);
      try {
        if (this.closed) throw new HttpError(503, 'SERVICE_STOPPING', 'This reader service is stopping.');
        if (req.headers.origin !== origin) throw new HttpError(403, 'ORIGIN_REJECTED', 'Use the configured workstation origin.');
        const url = new URL(req.url ?? '/', origin);
        const native = url.pathname.match(/^\/api\/v1\/app\/operations\/runs\/([^/]+)\/scanner\/socket$/);
        const demo = url.pathname.match(/^\/api\/v1\/demo\/operations\/runs\/([^/]+)\/scanner\/socket$/);
        const match = native ?? demo ?? url.pathname.match(/^\/api\/v1\/runs\/([^/]+)\/scanner\/socket$/);
        if (!match) throw new HttpError(404, 'NOT_FOUND', 'This device socket is not available.');
        const runId = match[1]!, credential = await auth(req, native ? 'product' : 'legacy'), role = url.searchParams.get('role');
        const revalidate = await this.options.admit(runId, credential);
        await revalidate();
        this.options.authorize(runId, credential, true);
        const connection = () => {
          this.options.authorize(runId, credential, true);
          if (role === 'gate') {
            const gate = this.gate(runId, credential, url.searchParams.get('contextId') ?? '');
            this.currentDevice(gate, credential);
            if (gate.revoked || gate.token_hash !== digest(url.searchParams.get('token') ?? ''))
              throw new HttpError(403, 'SCANNER_GRANT_REJECTED', 'Enroll a fresh Gate page.');
            return { id: gate.id, contextId: gate.id, peers: this.gates };
          }
          if (role === 'emulator') {
            const pairing = this.pairing(runId, credential, url.searchParams.get('pairingId') ?? '');
            const gate = this.gate(runId, credential, pairing.gate_context_id);
            this.currentDevice(gate, credential);
            if (pairing.revoked || gate.revoked || pairing.token_hash !== digest(url.searchParams.get('token') ?? ''))
              throw new HttpError(403, 'SCANNER_GRANT_REJECTED', 'Open the authorized reader emulator.');
            return { id: pairing.id, contextId: gate.id, peers: this.emulators };
          }
          throw new HttpError(403, 'SCANNER_ROLE_REQUIRED', 'Choose the granted device role.');
        };
        connection();
        await revalidate();
        if (this.closed) throw new HttpError(503, 'SERVICE_STOPPING', 'This reader service is stopping.');
        const { id, contextId, peers } = connection();
        if (peers.has(id)) throw new HttpError(409, 'SCANNER_ALREADY_CONNECTED', 'This reader connection is already present.');
        this.sockets.handleUpgrade(req, socket, head, ws => {
          // handleUpgrade installed the WebSocket's socket error handler.
          socket.off('error', transportError);
          const peer = { socket: ws, credential, revalidate, alive: true }; peers.set(id, peer);
          ws.on('pong', () => { peer.alive = true; });
          ws.on('error', () => {});
          ws.on('message', async data => {
            const finishMessage = telemetry?.begin('pendingScanner');
            let input: any;
            try {
              input = JSON.parse(String(data));
              if (role !== 'emulator') throw new HttpError(403, 'SCANNER_ROLE_REQUIRED', 'Gate presence cannot submit reader input.');
              await revalidate();
              if (this.closed || peers.get(id) !== peer) throw new HttpError(409, 'SCANNER_GRANT_REJECTED', 'This reader connection ended.');
              const scan = this.admit(runId, credential, id, input);
              await this.options.phase('admission-persisted', scan.scanId);
              await revalidate();
              this.notifyAttempt(scan);
              const finishProcessing = telemetry?.begin('pendingScanner');
              void this.process(runId, credential.reference.actorId, scan.scanId).catch(() => {}).finally(() => finishProcessing?.());
            } catch (error) {
              this.send(ws, { type: 'error', ...(typeof input?.scanId === 'string' ? { scanId: input.scanId } : {}), error: {
                code: error instanceof HttpError ? error.code : 'INVALID_SCANNER_FRAME',
                message: error instanceof HttpError ? error.message : 'Use the declared reader frame.',
              } });
            } finally {finishMessage?.();}
          });
          ws.on('close', () => {
            if (peers.get(id) !== peer) return;
            peers.delete(id);
            if (role === 'gate') this.pauseGate(contextId);
            this.broadcast(contextId);
          });
          this.broadcast(contextId);
        });
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 400;
        socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      } finally {finishUpgrade?.();}
    });
  }
  close() {
    this.closed = true;
    clearInterval(this.heartbeat); clearInterval(this.authorizationTimer);
    for (const peer of [...this.gates.values(), ...this.emulators.values()]) peer.socket.terminate();
    this.gates.clear(); this.emulators.clear();
    this.sockets.close();
  }
  async http(runId: string, credential: CredentialAuthority, route: string, method: string, url: URL, input?: unknown, namingContext: ScannerNamingContext = {}) {
    // Original observation and a retiring fence outlive submission rollout.
    // They still check the caller's exact credential, run and current visibility.
    const original = route === 'recover' && method === 'POST' || /^pairings\/[^/]+\/history$/.test(route) && method === 'GET';
    const retiring = ['pause', 'close'].includes(route) && method === 'POST';
    const revalidate = original || retiring
      ? async () => { this.options.authorize(runId, credential, false); }
      : await this.options.admit(runId, credential);
    await revalidate();
    const result = await this.httpCurrent(runId, credential, route, method, url, input, namingContext);
    await revalidate();
    this.options.authorize(runId, credential, false);
    return result;
  }
  private async httpCurrent(runId: string, credential: CredentialAuthority, route: string, method: string, url: URL, input?: unknown, namingContext: ScannerNamingContext = {}) {
    if (route === 'gates' && method === 'POST') {
      const b = gateInput.parse(input);
      const result = this.store.transaction(() => {
        const access = this.options.authorize(runId, credential, true);
        const ws = this.store.get('SELECT * FROM workstations WHERE id=? AND run_id=? AND actor_id=? AND mode=?', b.workstationId, runId, credential.reference.actorId, 'gate');
        if (!ws?.reader_id) throw new HttpError(403, 'GATE_WORKSTATION_REQUIRED', 'Choose your registered Gate workstation.');
        for (const old of this.store.all<GateRow>('SELECT * FROM scanner_gates WHERE run_id=? AND workstation_id=? AND revoked=0', runId, ws.id)) this.revokeGate(old.id);
        const gateContextId = randomUUID(), gateToken = opaque();
        this.store.run('INSERT INTO scanner_gates(id,run_id,actor_id,session_hash,credential_realm,tenant_id,workspace_id,workstation_id,reader_id,instance_id,token_hash,revoked,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?)', gateContextId, runId, credential.reference.actorId, credential.reference.id, credential.reference.realm, access.tenantId, access.workspaceId, ws.id, ws.reader_id, b.gateInstanceId, digest(gateToken), this.options.now());
        return { gateContextId, gateToken, workstationId: ws.id, readerId: ws.reader_id };
      });
      return { status: 201, body: result };
    }
    if (route === 'state' && method === 'GET') {
      const selected = url.searchParams.has('pairingId') ? this.pairing(runId, credential, url.searchParams.get('pairingId')!) : undefined;
      const row = this.gate(runId, credential, selected?.gate_context_id ?? url.searchParams.get('gateContextId') ?? '');
      return { status: 200, body: this.state(row, selected, credential) };
    }
    const history = route.match(/^pairings\/([^/]+)\/history$/);
    if (history && method === 'GET') {
      const pairing = this.pairing(runId, credential, history[1]!);
      const attempts = this.store.all<AttemptRow>('SELECT * FROM scanner_attempts WHERE run_id=? AND actor_id=? AND credential_realm=? ORDER BY created DESC,scan_id', runId, credential.reference.actorId, credential.reference.realm).map(row => JSON.parse(row.record) as ScannerAttempt).filter(scan=>{try{this.authorizeAttempt(credential,scan);return true;}catch(error){if(error instanceof HttpError&&[403,404].includes(error.status))return false;throw error;}});
      return { status: 200, body: { current: attempts.filter(scan => scan.pairingId === pairing.id), previousPairings: attempts.filter(scan => scan.pairingId !== pairing.id) } };
    }
    const roster = route.match(/^pairings\/([^/]+)\/roster$/);
    if (roster && method === 'GET') {
      const pairing = this.pairing(runId, credential, roster[1]!);
      const { state } = this.options.retainedSnapshot?.(runId, credential, pairing.flight_leg_id) ?? this.options.snapshot(runId);
      const passengers = state.passengerLegs.filter(p => p.flightLegId === pairing.flight_leg_id).map(leg => {
        const person = state.passengers.find(p => p.id === leg.passengerId)!;
        const document = state.boardingDocuments.find(d => d.passengerLegId === leg.id);
        const issuance = document ? this.store.get<IssuanceRow>('SELECT * FROM scanner_issuances WHERE run_id=? AND document_id=? AND document_revision=?', runId, document.id, document.revision) : undefined;
        return { passengerLegId: leg.id, passengerName: `${person.givenName} ${person.familyName}`, seat: leg.seat,
          accepted: leg.accepted, boarded: leg.boarded, holdReason: leg.hold?.reason ?? null,
          currentIssuedReference: issuance?.reference ?? null };
      });
      return { status: 200, body: { pairing: this.publicPairing(pairing), passengers } };
    }
    const pass = route.match(/^pairings\/([^/]+)\/passes\/([^/]+)$/);
    if (pass && method === 'GET') {
      const pairing = this.pairing(runId, credential, pass[1]!);
      const snapshot = this.options.retainedSnapshot?.(runId, credential, pairing.flight_leg_id) ?? this.options.snapshot(runId);
      const leg = snapshot.state.passengerLegs.find(p => p.id === pass[2]);
      if (leg?.flightLegId !== pairing.flight_leg_id) throw new HttpError(404, 'PASSENGER_LEG_NOT_FOUND', 'Choose a passenger on the paired dated flight.');
      const rendered = await this.renderedPass(this.issued(this.currentPass(runId, leg.id, snapshot)));
      await this.options.phase('after-pass-render', pairing.id);
      this.pairing(runId, credential, pairing.id);
      this.options.retainedSnapshot?.(runId, credential, pairing.flight_leg_id);
      return { status: 200, body: rendered };
    }
    if (route === 'recover' && method === 'POST') {
      const b = scannerRecoverySchema.parse(input);
      const row = this.store.transaction(() => {
        const pairing = this.pairing(runId, credential, b.pairingId);
        const admitted = this.store.get<AttemptRow>('SELECT * FROM scanner_attempts WHERE run_id=? AND actor_id=? AND scan_id=? AND credential_realm=?', runId, credential.reference.actorId, b.scanId, credential.reference.realm);
        if (admitted) return admitted;
        const signature = canonical(b);
        const old = this.store.get('SELECT request FROM scanner_fences WHERE run_id=? AND actor_id=? AND scan_id=?', runId, credential.reference.actorId, b.scanId);
        if (old && old.request !== signature) throw new HttpError(409, 'SCAN_ID_REUSED', 'Recover the unchanged original presentation.');
        if (!old) this.store.run('INSERT INTO scanner_fences VALUES(?,?,?,?,?)', runId, credential.reference.actorId, b.scanId, signature, this.options.now());
        // This write and admission use the same writer transaction order. A delayed
        // original send cannot slip through after Not received is returned.
        if (pairing.arm_id === b.armId) this.pauseGate(pairing.gate_context_id);
        this.store.afterCommit(() => this.broadcast(pairing.gate_context_id));
        return undefined;
      });
      if (!row) return { status: 200, body: { admission: 'not-received', scanId: b.scanId, fenced: true } };
      const scan = JSON.parse(row.record) as ScannerAttempt;
      this.authorizeAttempt(credential,scan);
      if (!matchesPresentation(scan, b.pairingId, b)) throw new HttpError(409, 'SCAN_ID_REUSED', 'Recover the unchanged original presentation.');
      let resolved = await this.process(runId, credential.reference.actorId, b.scanId, true);
      if (resolved.status === 'outcome-unknown') resolved = await this.process(runId, credential.reference.actorId, b.scanId, true);
      this.notifyAttempt(resolved);
      await this.options.phase('before-http-response', b.scanId);
      this.pairing(runId,credential,b.pairingId);this.authorizeAttempt(credential,resolved);
      return { status: 200, body: { admission: 'admitted', scan: resolved } };
    }
    const fault = route.match(/^pairings\/([^/]+)\/faults$/);
    if (fault && method === 'POST') {
      const b = scannerFaultSchema.parse(input);
      const access = this.options.authorize(runId, credential, true);
      if (access.role !== 'facilitator') throw new HttpError(403, 'FORBIDDEN', 'A facilitator must arm this reader fault.');
      const pairing = this.pairing(runId, credential, fault[1]!);
      if (pairing.revoked) throw new HttpError(409, 'PAIRING_REVOKED', 'Choose the current paired reader.');
      if (b.fault === 'lost-reply') {
        this.store.run('UPDATE scanner_pairings SET lose_reply=1 WHERE id=?', pairing.id);
        return { status: 200, body: { fault: b.fault, armed: true } };
      }
      if (b.fault === 'malformed-payload') return { status: 200, body: { fault: b.fault, issuedPass: null, rawPayload: 'M1MALFORMED' } };
      const { state } = this.options.snapshot(runId);
      let selected: IssuanceRow | undefined;
      if (b.fault === 'wrong-flight') {
        const leg = state.passengerLegs.find(p => p.flightLegId !== pairing.flight_leg_id && state.boardingDocuments.some(d => d.passengerLegId === p.id));
        if (leg) selected = this.currentPass(runId, leg.id);
      } else {
        selected = this.store.all<IssuanceRow>('SELECT * FROM scanner_issuances WHERE run_id=? ORDER BY document_revision DESC,reference', runId).find(row => {
          const facts = this.issued(row), leg = state.passengerLegs.find(p => p.id === facts.passengerLegId), current = state.boardingDocuments.find(d => d.id === row.document_id);
          return leg?.flightLegId === pairing.flight_leg_id && (!b.passengerLegId || leg.id === b.passengerLegId) && !!current && current.revision > row.document_revision;
        });
      }
      if (!selected) throw new HttpError(422, 'FAULT_PASS_UNAVAILABLE', 'This fault needs an existing issued pass.');
      const issuedPass = await this.renderedPass(this.issued(selected));
      this.options.authorize(runId, credential, true);
      this.pairing(runId,credential,pairing.id);this.options.authorizeFlight?.(runId,credential,issuedPass.flight.id);
      return { status: 200, body: { fault: b.fault, issuedPass, rawPayload: issuedPass.rawPayload } };
    }
    if (route === 'pairings' && method === 'POST') {
      const b = pairingInput.parse(input);
      const result = this.store.transaction(() => {
        this.options.authorize(runId, credential, true);
        const gate = this.gate(runId, credential, b.gateContextId);
        this.currentDevice(gate, credential);
        if (gate.revoked || !this.gates.has(gate.id)) throw new HttpError(409, 'GATE_DISCONNECTED', 'Keep this Gate page connected before pairing.');
        const previous = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE run_id=? AND workstation_id=? AND reader_id=? AND revoked=0', runId, gate.workstation_id, gate.reader_id);
        if (previous && !b.replace) throw new HttpError(409, 'PAIRING_EXISTS', 'Use Replace emulator to change this pairing.');
        const { state } = this.options.snapshot(runId);
        const flight = state.flights.find(f => f.id === b.flightLegId), reader = state.devices.find(d => d.id === gate.reader_id);
        if (!flight || reader?.workstationId !== gate.workstation_id || reader.flightLegId !== flight.id || reader.gate !== flight.gate)
          throw new HttpError(409, 'READER_BINDING_REQUIRED', 'Bind this reader to the selected dated flight first.');
        if (previous) this.store.run('UPDATE scanner_pairings SET revoked=1,arm_id=NULL WHERE id=?', previous.id);
        const id = randomUUID(), emulatorToken = opaque();
        this.store.run('INSERT INTO scanner_pairings(id,gate_context_id,run_id,actor_id,tenant_id,workspace_id,workstation_id,reader_id,reader_binding_revision,flight_leg_id,flight,token_hash,revoked,arm_id,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,NULL,?)', id, gate.id, runId, credential.reference.actorId, gate.tenant_id, gate.workspace_id, gate.workstation_id, gate.reader_id, reader.bindingRevision ?? 1, flight.id, JSON.stringify(flight), digest(emulatorToken), this.options.now());
        const row = this.store.get<PairingRow>('SELECT * FROM scanner_pairings WHERE id=?', id)!;
        this.store.afterCommit(() => this.broadcast(gate.id));
        return { pairing: this.publicPairing(row), emulatorToken };
      });
      return { status: 201, body: result };
    }
    if (route === 'arm' && method === 'POST') {
      const b = armInput.parse(input);
      const result = this.store.transaction(() => {
        this.options.authorize(runId, credential, true);
        const gate = this.gate(runId, credential, b.gateContextId), pairing = this.pairing(runId, credential, b.pairingId);
        this.currentDevice(gate, credential);
        if (gate.revoked || pairing.revoked || pairing.gate_context_id !== gate.id || !this.gates.has(gate.id)) throw new HttpError(409, 'GATE_CONTEXT_REVOKED', 'Pair the present Gate page before arming.');
        if (b.armVersion !== gate.arm_version) throw new HttpError(409, 'ARM_INTENT_EXPIRED', 'The reader was paused or armed after this request. Return to Boarding and arm explicitly again.');
        const { state } = this.options.snapshot(runId);
        const flight = state.flights.find(f => f.id === pairing.flight_leg_id), reader = state.devices.find(d => d.id === pairing.reader_id);
        if (!flight || reader?.bindingRevision !== pairing.reader_binding_revision || !currentReadiness(state, flight, gate.workstation_id, pairing.reader_id))
          throw new HttpError(409, 'READINESS_REQUIRED', 'Acknowledge this flight and reader before arming.');
        const clientAttribution = this.options.admitClient?.(runId, credential, namingContext);
        if (clientAttribution && clientAttribution.station !== state.workstations.find(ws => ws.id === pairing.workstation_id)?.station)
          throw new HttpError(409, 'CLIENT_STATION_CHANGED', 'Arm an operating reader at the current client station.');
        pairing.arm_id = randomUUID();
        gate.arm_version++;
        this.store.run('UPDATE scanner_gates SET arm_version=? WHERE id=?', gate.arm_version, gate.id);
        this.store.run('INSERT INTO scanner_client_contexts VALUES(?,?,?)', pairing.arm_id, pairing.id, JSON.stringify(namingContext));
        this.store.run('UPDATE scanner_pairings SET arm_id=? WHERE id=?', pairing.arm_id, pairing.id);
        this.store.afterCommit(() => this.broadcast(gate.id));
        return this.state(gate, pairing, credential);
      });
      return { status: 200, body: result };
    }
    if (['pause', 'close'].includes(route) && method === 'POST') {
      const b = contextInput.parse(input);
      const gate = this.gate(runId, credential, b.gateContextId);
      this.store.transaction(() => {
        if (route === 'close') this.revokeGate(gate.id);
        else {
          this.pauseGate(gate.id);
          this.store.afterCommit(() => this.broadcast(gate.id));
        }
      });
      return { status: 200, body: route === 'close' ? { status: 'closed' } : this.state(this.gate(runId, credential, gate.id),undefined,credential) };
    }
    throw new HttpError(404, 'SCANNER_ROUTE_NOT_FOUND', 'This scanner route is not available.');
  }
}
