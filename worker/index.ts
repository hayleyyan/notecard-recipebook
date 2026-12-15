import type { Env } from './types';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, hasDb: Boolean(env.DB) });
    }

    return new Response('Not found', { status: 404 });
  },
};
