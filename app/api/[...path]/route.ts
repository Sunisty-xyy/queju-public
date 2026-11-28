// The plain Node ESM engine is shared with local QA and Next standalone.
// @ts-expect-error no declaration file is needed for this internal module
import { api } from '../../../lib/game-server.mjs';
import { gzipSync } from 'node:zlib';

export const runtime = 'nodejs';

type FakeResponse = {
  status?: number;
  headers?: Record<string, string>;
  payload?: string | Uint8Array;
  writeHead: (status: number, headers: Record<string, string>) => void;
  end: (payload?: string) => void;
};

async function forward(request: Request) {
  const url = new URL(request.url);
  const rawBody = request.method === 'GET' || request.method === 'HEAD'
    ? Buffer.alloc(0)
    : Buffer.from(await request.arrayBuffer());
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const req = {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers,
    async *[Symbol.asyncIterator]() {
      if (rawBody.length) yield rawBody;
    },
  };
  let resolveResponse!: (response: Response) => void;
  const responsePromise = new Promise<Response>((resolve) => {
    resolveResponse = resolve;
  });
  const res: FakeResponse = {
    writeHead(status, responseHeaders) {
      this.status = status;
      this.headers = responseHeaders;
    },
    end(payload = '') {
      this.payload = payload;
      const status = this.status || 200;
      const responseHeaders = { ...(this.headers || {}) };
      let body: string | ArrayBuffer | null = status === 204 || status === 304 ? null : payload;
      const acceptsGzip = /\bgzip\b/i.test(String(headers['accept-encoding'] || ''));
      if (typeof payload === 'string'
        && Buffer.byteLength(payload, 'utf8') >= 16 * 1024
        && acceptsGzip
        && !responseHeaders['content-encoding']) {
        const compressed = new Uint8Array(gzipSync(Buffer.from(payload, 'utf8')));
        body = compressed.buffer;
        responseHeaders['content-encoding'] = 'gzip';
        responseHeaders.vary = responseHeaders.vary
          ? `${responseHeaders.vary}, Accept-Encoding`
          : 'Accept-Encoding';
        delete responseHeaders['content-length'];
      }
      resolveResponse(new Response(body, {
        status,
        headers: responseHeaders,
      }));
    },
  };
  const parts = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  await api(req, res, parts, url);
  return responsePromise;
}

export async function GET(request: Request) {
  return forward(request);
}

export async function POST(request: Request) {
  return forward(request);
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      allow: 'GET, POST, OPTIONS',
      'cache-control': 'no-store',
    },
  });
}
