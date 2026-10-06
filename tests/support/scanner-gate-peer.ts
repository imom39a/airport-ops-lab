import { WebSocket } from 'ws';

// A separate public Gate peer lets a process test suspend its event loop. The
// live TCP connection remains open while native ping/pong can no longer reply.
const url = process.env.SCANNER_PEER_URL, cookie = process.env.SCANNER_PEER_COOKIE, origin = process.env.SCANNER_PEER_ORIGIN;
if (!url || !cookie || !origin) throw new Error('A Gate peer needs its public URL, cookie and origin.');
const socket = new WebSocket(url, { headers: { Cookie: cookie, Origin: origin } });
socket.on('open', () => process.stdout.write('READY\n'));
socket.on('close', () => process.exit(0));
socket.on('error', error => { process.stderr.write(error.message); process.exit(1); });
socket.on('unexpected-response', (_request, response) => { process.stderr.write(`Upgrade denied: ${response.statusCode}`); process.exit(1); });
