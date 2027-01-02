import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// Run the original Nest entry points with their ordinary argv and working directory.
// A lost IPC connection means the supervisor died. Do not leave a scheduler behind.
if (!process.connected) process.exit(1);
process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'));
const path = process.argv[2] === 'product' ? 'apps/api/src/server.ts' : 'scripts/start-orgops.ts';
await import(pathToFileURL(resolve(path)).href);
process.send?.('started');
