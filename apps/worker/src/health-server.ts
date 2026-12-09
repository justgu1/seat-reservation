import { createServer, type Server } from 'node:http';

/** Minimal HTTP for the orchestrator: `live` always, `ready` only while every dependency is up. */
export function startHealthServer(port: number, ready: () => Promise<boolean>): Promise<Server> {
  const server = createServer((request, response) => {
    const send = (status: number, ok: boolean) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: ok ? 'ok' : 'unavailable' }));
    };
    if (request.url === '/health/live') send(200, true);
    else if (request.url === '/health/ready') {
      void ready()
        .catch(() => false)
        .then((ok) => {
          send(ok ? 200 : 503, ok);
        });
    } else send(404, false);
  });
  return new Promise((resolve) => {
    server.listen(port, () => {
      resolve(server);
    });
  });
}
