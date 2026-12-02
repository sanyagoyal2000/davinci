import type { FastifyReply, FastifyRequest } from 'fastify';

export interface SseStream {
  send(event: string, data: unknown): void;
  end(): void;
  closed(): boolean;
}

/** Server-Sent Events over a hijacked Fastify reply. */
export function openSse(req: FastifyRequest, reply: FastifyReply): SseStream {
  reply.hijack();
  const origin = req.headers.origin;
  const headers: Record<string, string> = {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  };
  const allowed = (reply.server as unknown as { corsOrigins?: string[] }).corsOrigins ?? [];
  if (origin && allowed.includes(origin)) headers['access-control-allow-origin'] = origin;
  reply.raw.writeHead(200, headers);
  let closed = false;
  reply.raw.on('close', () => {
    closed = true;
  });
  return {
    send(event, data) {
      if (closed) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      if (!closed) reply.raw.end();
      closed = true;
    },
    closed: () => closed,
  };
}
