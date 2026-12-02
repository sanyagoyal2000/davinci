import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { DecisionResponseSchema } from '../src/services/decision.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
let client: Client;

beforeAll(async () => {
  t = await startTestApp();
  client = new Client({ name: 'contract-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${t.base}/mcp`)));
});
afterAll(async () => {
  await client.close();
  await t.close();
});

const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });

describe('MCP server (Streamable HTTP, SDK client)', () => {
  it('tools/list advertises exactly the four research tools with scope and UI metadata', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(['compare_products', 'evaluate_product_requirements', 'find_products_for_need', 'get_purchase_options']);
    for (const tool of tools) {
      expect(tool.description).toContain('Ridgeline brand catalog only, not a market-wide ranking');
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.outputSchema).toBeDefined();
    }
    const withUi = tools.filter((x) => (x._meta as any)?.ui?.resourceUri === 'ui://ridgeline/decision-card').map((x) => x.name);
    expect(withUi.sort()).toEqual(['compare_products', 'evaluate_product_requirements']);
  });

  it('serves the decision card as an MCP App resource', async () => {
    const { resources } = await client.listResources();
    expect(resources[0]).toMatchObject({ uri: 'ui://ridgeline/decision-card', mimeType: 'text/html;profile=mcp-app' });
    const r = await client.readResource({ uri: 'ui://ridgeline/decision-card' });
    const html = (r.contents[0] as { text: string }).text;
    expect(html).toContain('RIDGELINE OUTDOOR');
    expect(html).toContain("callServerTool({ name: 'evaluate_product_requirements'");
    // DaVinci is invisible to the shopper: no DaVinci branding in markup or rendered strings.
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, '');
    expect(visible).not.toMatch(/davinci/i);
    expect(html).not.toMatch(/DaVinci Commerce/);
  });

  it('every tool returns the shared contract plus a text fallback', async () => {
    const results = [
      await call('find_products_for_need', { need_text: 'Waterproof jacket for 3 days of Highland hiking, over a thick fleece, under £200' }),
      await call('evaluate_product_requirements', { scenario_id: 's1' }),
      await call('compare_products', { product_ids: ['RL-CG3L', 'RL-MNP'], criteria: [{ key: 'rain_light' }, { key: 'packable' }] }),
      await call('get_purchase_options', { product_id: 'RL-CG3L', size: 'L', market: 'GB' }),
    ];
    for (const r of results) {
      expect(DecisionResponseSchema.safeParse(r.structuredContent).success).toBe(true);
      const text = (r.content as { type: string; text: string }[])[0];
      expect(text.type).toBe('text');
      expect(text.text.length).toBeGreaterThan(20);
    }
    const [find, ev, cmp, buy] = results.map((r) => r.structuredContent as any);
    expect(find.candidates.map((c: any) => c.id)).toEqual(['RL-CG3L', 'RL-MNP']);
    expect(ev.candidates[0].status).toBe('needs_clarification');
    expect(ev.missing_user_inputs).toEqual(['chest_measurement_cm']);
    expect(ev.unknown_product_facts).toEqual([]);
    expect(cmp.candidates[0].id).toBe('RL-MNP');
    expect(cmp.trade_offs.length).toBeGreaterThan(0);
    expect(buy.purchase_options.map((p: any) => p.seller)).toEqual(['Ridgeline direct', 'Authorized retailer']);
    expect(buy.purchase_options.every((p: any) => p.availability === 'unknown')).toBe(true);
  });

  it('rejects invalid arguments with JSON-RPC errors', async () => {
    const bad: [string, Record<string, unknown>, RegExp][] = [
      ['evaluate_product_requirements', { scenario_id: 's1', shopper_context: { chest_measurement_cm: 300 } }, /chest_measurement_cm/],
      ['evaluate_product_requirements', { requirements: [{ key: 'warp_drive' }] }, /Unknown requirement key/],
      ['evaluate_product_requirements', { scenario_id: 's1', surprise: true }, /Unrecognized key|unrecognized/i],
      ['find_products_for_need', {}, /Provide need_text/],
      ['compare_products', { product_ids: ['RL-CG3L'] }, /product_ids/],
      ['get_purchase_options', { product_id: 'RL-NOPE' }, /Unknown product_id/],
      ['get_purchase_options', { product_id: 'RL-CG3L', size: 'XXL' }, /does not exist/],
      ['find_products_for_need', { scenario_id: 's9' }, /Unknown scenario_id/],
      ['find_products_for_need', { requirements: [{ key: 'budget', value: 'cheap' }] }, /numeric value/],
    ];
    for (const [name, args, re] of bad) {
      const err = await call(name, args).catch((e) => e);
      expect(err, `${name} ${JSON.stringify(args)}`).toBeInstanceOf(McpError);
      expect((err as McpError).code).toBe(-32602);
      expect((err as McpError).message).toMatch(re);
    }
  });

  it('rejects place_order and any unadvertised tool', async () => {
    const err = (await call('place_order', { product_id: 'RL-CG3L' }).catch((e) => e)) as McpError;
    expect(err).toBeInstanceOf(McpError);
    expect(err.message).toContain('Only public research tools are available');
  });

  it('logs every call with validity, latency and release version', async () => {
    const { body } = await t.api('GET', '/api/mcp-logs');
    expect(body.length).toBeGreaterThan(10);
    const blocked = body.find((l: any) => l.tool === 'place_order');
    expect(blocked).toMatchObject({ valid: false, release_version: 1, method: 'tools/call' });
    expect(typeof blocked.latency_ms).toBe('number');
    expect(body.some((l: any) => l.method === 'tools/list')).toBe(true);
  });

  it('GET /mcp is 405 (stateless server)', async () => {
    const res = await fetch(`${t.base}/mcp`);
    expect(res.status).toBe(405);
  });
});
