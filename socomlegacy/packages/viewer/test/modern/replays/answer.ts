/** A minimal answer (status, ok, json). */
export function answer(status: number, body?: unknown): Response {
  return { status, ok: status >= 200 && status < 300, json: async () => { if (body === undefined) throw new SyntaxError('no body'); return JSON.parse(JSON.stringify(body)); } } as Response;
}
