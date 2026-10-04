import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline';

const terminal = createInterface({ input: process.stdin, output: process.stderr, terminal: Boolean(process.stdin.isTTY) });
terminal.question('Local staff password (do not commit it): ', password => {
  if (password.length < 12) { console.error('Use at least 12 characters.'); process.exitCode = 1; }
  else {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }).toString('hex');
    process.stdout.write(`scrypt$65536$8$1$${salt}$${hash}\n`);
  }
  terminal.close();
});
