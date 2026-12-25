// Test-only: with the fake model (E2E_ALLOWED_PORTS) the DSH process may reach those local ports and
// nothing else, so no plugin can probe a real local service. It proves itself on load: a listener of
// the test (E2E_CANARY_PORT) that is not on the list must be out of reach. Otherwise the process ends.
// E2E_GUARD_LOG gets one line per verified process and per refused connection.
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const note = (line) => {
  try {
    appendFileSync(process.env.E2E_GUARD_LOG, `${line}\n`);
  } catch {}
};

if (process.env.E2E_ALLOWED_PORTS) {
  const allowed = new Set(process.env.E2E_ALLOWED_PORTS.split(','));
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guarded(...args) {
    const first = Array.isArray(args[0]) ? args[0] : args;
    const to = first[0] && typeof first[0] === 'object' ? first[0] : { port: first[0], host: first[1] };
    const local = !to.host || to.host === '127.0.0.1' || to.host === 'localhost';
    if (to.path || (local && allowed.has(String(to.port)))) return connect.apply(this, args);
    if (String(to.port) !== process.env.E2E_CANARY_PORT) note(`refused ${to.host || 'localhost'}:${to.port}`);
    process.nextTick(() => this.destroy(Object.assign(new Error('refused by the e2e guard'), { code: 'E2E_REFUSED' })));
    return this;
  };
  const outcome = await new Promise((done) => {
    const socket = net.connect(Number(process.env.E2E_CANARY_PORT), '127.0.0.1');
    socket.once('connect', () => done('reached the test listener'));
    socket.once('error', (error) => done(error.code));
    socket.setTimeout(3000, () => done('timeout'));
  });
  if (outcome !== 'E2E_REFUSED') {
    note(`NOT GUARDED ${process.pid}: ${outcome}`);
    process.exit(70);
  }
  note(`guarded ${process.pid}`);
}
