// A free TCP port for the game server. There is a short race between closing this probe and the server binding
// the port; server-process.js retries on EADDRINUSE (see NOTES-for-game-ui.md, note 2).
import net from 'node:net';

/** @returns {Promise<number>} */
export function findFreePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, host, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}
