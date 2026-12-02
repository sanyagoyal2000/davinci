import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateDocument, DiscoveryError } from '../src/pap/discovery.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

const run = async (condition: string) => (await t.sse('/api/pap/test', { condition })).filter((e) => e.event === 'trace').map((e) => e.data);

describe('PAP discovery lab (AC7)', () => {
  it('serves poppy.json with the verified field subset', async () => {
    const doc = (await t.api('GET', '/.well-known/poppy.json')).body;
    expect(doc.protocol_version).toBe('1.0');
    expect(doc.organization.domain).toBe(new URL(t.base).host);
    expect(doc.apis[0]).toMatchObject({ type: 'mcp', url: `${t.base}/mcp` });
  });

  it('valid case reaches tools/list and evaluation', async () => {
    const trace = await run('valid');
    expect(trace.map((e: any) => e.title)).toEqual([
      'Read brand discovery document',
      'Validate discovery fields',
      'Inspect advertised research tools',
      'Find candidates for the current scenario',
      'Evaluate with the shared decision engine',
      'Return the next supported step',
    ]);
    expect(trace.some((e: any) => e.fail)).toBe(false);
  });

  it.each([
    ['domain', 'Organization domain does not match'],
    ['version', 'No compatible protocol version'],
    ['endpoint', 'MCP endpoint must use HTTPS'],
    ['missing', 'No supported API advertised'],
  ])('%s fault stops with the right message', async (condition, message) => {
    const trace = await run(condition);
    const last = trace.at(-1);
    expect(last.fail).toBe(true);
    expect(last.description).toContain(message);
    expect(trace.some((e: any) => e.title === 'Inspect advertised research tools')).toBe(false);
  });

  it('blocked account action: place_order is rejected', async () => {
    const trace = await run('blocked');
    expect(trace.at(-1).title).toBe('Unadvertised account action rejected');
    expect(trace.at(-1).description).toContain('Only public research tools are available');
  });

  it('rejects insecure and wrong-path documents without the loopback exception', () => {
    const doc = { protocol_version: '1.0', organization: { name: 'x', domain: 'shop.example' }, apis: [{ type: 'mcp', url: 'https://shop.example/mcp' }] };
    expect(validateDocument(doc, new URL('https://shop.example/.well-known/poppy.json'), false).mcp).toBe('https://shop.example/mcp');
    expect(() => validateDocument(doc, new URL('http://localhost/.well-known/poppy.json'), false)).toThrow(DiscoveryError);
    expect(() => validateDocument(doc, new URL('https://shop.example/.well-known/poppy.json?x=1'), false)).toThrow('without a query');
    expect(() => validateDocument({ ...doc, apis: [{ type: 'openapi', url: 'https://x' }] }, new URL('https://shop.example/.well-known/poppy.json'), false)).toThrow('no MCP interface');
  });
});
