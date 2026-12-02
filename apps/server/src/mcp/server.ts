import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { DecisionResponseSchema, TOOL_DESCRIPTIONS, TOOL_INPUTS, TOOL_NAMES, ToolInputError, cardDetail, runTool, type ToolName } from '../services/decision.js';
import { logMcpCall } from './log.js';
import { decisionCardHtml } from './ui.js';

export const CARD_URI = 'ui://ridgeline/decision-card';
const CARD_TOOLS: ToolName[] = ['evaluate_product_requirements', 'compare_products'];
export const BLOCKED_MESSAGE = 'Only public research tools are available';

export function toolDefinitions() {
  const output = z.toJSONSchema(DecisionResponseSchema) as Record<string, unknown>;
  delete output.$schema;
  return TOOL_NAMES.map((name) => {
    const input = z.toJSONSchema(TOOL_INPUTS[name]) as Record<string, unknown>;
    delete input.$schema;
    return {
      name,
      title: name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: input as { type: 'object'; [k: string]: unknown },
      outputSchema: output as { type: 'object'; [k: string]: unknown },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      ...(CARD_TOOLS.includes(name) ? { _meta: { ui: { resourceUri: CARD_URI }, [RESOURCE_URI_META_KEY]: CARD_URI } } : {}),
    };
  });
}

/**
 * Low-level MCP server so invalid input and unadvertised tools become JSON-RPC errors
 * (McpServer would wrap them as isError tool results).
 */
export function buildMcpServer(db: Db, channel: string): Server {
  const server = new Server(
    { name: 'ridgeline-decision-service', title: 'Ridgeline product research (DaVinci, fictional pilot)', version: '1.0.0' },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        'Public product research for Ridgeline Outdoor (fictional). Brand catalog only, not a market-wide ranking. ' +
        'Statuses come from a deterministic engine over brand-approved, published knowledge. Unknown is not unsuitable. ' +
        'Ask the shopper for any missing_user_inputs, then call evaluate_product_requirements again. No account, order or payment actions exist.',
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const started = Date.now();
    const tools = toolDefinitions();
    logMcpCall(db, { channel, method: 'tools/list', tool: null, args: null, valid: true, error: null, latency_ms: Date.now() - started, unknown_product_facts: null });
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const started = Date.now();
    const { name, arguments: args } = req.params;
    const log = (valid: boolean, error: string | null, unknown: string[] | null, top_status: string | null = null) =>
      logMcpCall(db, { channel, method: 'tools/call', tool: name, args: args ?? {}, valid, error, latency_ms: Date.now() - started, unknown_product_facts: unknown, top_status });
    if (!TOOL_NAMES.includes(name as ToolName)) {
      log(false, BLOCKED_MESSAGE, null);
      throw new McpError(ErrorCode.InvalidParams, `${BLOCKED_MESSAGE}. "${name}" is not offered: no account, order or payment actions exist.`);
    }
    try {
      const out = runTool(db, name, args ?? {});
      log(true, null, out.structured.unknown_product_facts, out.structured.candidates[0]?.status ?? null);
      return {
        content: [
          { type: 'text' as const, text: out.text },
          { type: 'text' as const, text: JSON.stringify(out.structured) },
        ],
        structuredContent: out.structured as unknown as Record<string, unknown>,
        _meta: { 'davinci/detail': cardDetail(out) },
      };
    } catch (e) {
      if (e instanceof ToolInputError) {
        log(false, e.message, null);
        throw new McpError(ErrorCode.InvalidParams, `Invalid arguments for ${name}: ${e.message}`);
      }
      log(false, String(e), null);
      throw e;
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: CARD_URI,
        name: 'Ridgeline decision card',
        description: 'Interactive comparison, fit check and evidence card shown to the shopper (MCP App).',
        mimeType: RESOURCE_MIME_TYPE,
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri !== CARD_URI) throw new McpError(ErrorCode.InvalidParams, `Unknown resource ${req.params.uri}`);
    return {
      contents: [
        {
          uri: CARD_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: decisionCardHtml(),
          _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } } },
        },
      ],
    };
  });

  return server;
}
