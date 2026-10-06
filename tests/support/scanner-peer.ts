import { EventEmitter } from 'node:events';
import { WebSocket, type WebSocket as Socket } from 'ws';
import type { LabClient } from '../api/helpers.ts';

export class ScannerPeer {
  readonly messages: any[] = [];
  private events = new EventEmitter();
  private constructor(readonly socket: Socket) {
    socket.on('message', data => {
      const value = JSON.parse(String(data)); this.messages.push(value); this.events.emit('message', value);
    });
    socket.on('error', () => {});
  }
  static async connect(client: LabClient, query: string, origin = client.origin) {
    const socket = new WebSocket(client.base.replace(/^http/, 'ws') + `/api/v1/runs/${client.runId}/scanner/socket?${query}`, { headers: { Cookie: client.cookie, Origin: origin } });
    const peer = new ScannerPeer(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
      socket.once('unexpected-response', (_request, response) => { socket.terminate(); reject(new Error(`WebSocket upgrade rejected: ${response.statusCode}`)); });
    });
    return peer;
  }
  send(value: unknown) { this.socket.send(JSON.stringify(value)); }
  waitFor(predicate: (value: any) => boolean, timeout = 5000): Promise<any> {
    const existing = this.messages.find(predicate); if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const onMessage = (value: any) => { if (predicate(value)) { clearTimeout(timer); this.events.off('message', onMessage); resolve(value); } };
      const timer = setTimeout(() => { this.events.off('message', onMessage); reject(new Error('Expected scanner frame not received: ' + JSON.stringify(this.messages))); }, timeout);
      this.events.on('message', onMessage);
    });
  }
  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    await new Promise<void>(resolve => { this.socket.once('close', () => resolve()); this.socket.close(); });
  }
}
