import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

/** TCP proxy that holds every chunk back for `delayMs` (in order), so requests that reach MongoDB take long. */
export async function startSlowProxy(host: string, port: number) {
  const sockets = new Set<Socket>();
  let delayMs = 0;
  const server = createServer((client) => {
    const upstream = connect(port, host);
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      sockets.add(from);
      let chain = Promise.resolve();
      from.on('data', (chunk) => {
        const wait = delayMs;
        chain = chain.then(
          () =>
            new Promise<void>((resolve) =>
              setTimeout(() => {
                to.write(chunk);
                resolve();
              }, wait),
            ),
        );
      });
      from.on('error', () => to.destroy());
      from.on('close', () => to.destroy());
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    delay: (ms: number) => {
      delayMs = ms;
    },
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
