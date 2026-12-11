import {
  createServer,
  type IncomingHttpHeaders,
  type ServerResponse,
} from 'node:http';

export type ProviderCall = {
  method?: string;
  path?: string;
  headers: IncomingHttpHeaders;
  body?: Record<string, unknown>;
};

export function json(response: ServerResponse, payload: unknown, status = 200) {
  response
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify(payload));
}

export function chat(content = '{"suggestions":[]}') {
  return { choices: [{ finish_reason: 'stop', message: { content } }] };
}

export function messagesReply(
  text = '{"suggestions":[]}',
  stopReason = 'end_turn',
) {
  return { stop_reason: stopReason, content: [{ type: 'text', text }] };
}

export async function startContractProvider(
  handle: (
    call: ProviderCall,
    response: ServerResponse,
  ) => void | Promise<void>,
) {
  const requests: ProviderCall[] = [];
  const aborted: ProviderCall[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      let data = '';
      request.setEncoding('utf8');
      for await (const chunk of request) data += chunk;
      const call = {
        method: request.method,
        path: request.url,
        headers: request.headers,
        body: data ? JSON.parse(data) : undefined,
      };
      requests.push(call);
      response.on('close', () => {
        if (!response.writableEnded) aborted.push(call);
      });
      await handle(call, response);
    })().catch(() => {
      if (!response.headersSent) response.writeHead(400);
      response.end();
    });
  });

  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Mock provider did not bind to loopback.');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    aborted,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
