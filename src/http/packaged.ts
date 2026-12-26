// Where the Windows and Android apps start the server. They read the port from the first line it prints.
import { start } from './server.ts';

const { port, stop, busy } = await start({ anyPort: true });
console.log(`PIXVIDS_PORT=${port}`);
// Windows can't ask a program to stop with a signal, so its app sends a message.
(process as any).parentPort?.on('message', (m: { data: unknown }) => m.data === 'stop' && stop());
// The phone app keeps the phone awake only while there is work.
let was = false;
setInterval(() => { if (busy() !== was) console.log(`PIXVIDS_BUSY=${(was = !was) ? 1 : 0}`); }, 1000).unref();
