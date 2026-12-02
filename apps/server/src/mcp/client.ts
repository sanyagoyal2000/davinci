import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpError } from '@modelcontextprotocol/sdk/types.js';

export interface McpCallOutcome {
  ok: boolean;
  result?: {
    content: { type: string; text?: string }[];
    structuredContent?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
  latency_ms: number;
}

/** A real MCP client (SDK) talking Streamable HTTP to a DaVinci MCP endpoint. */
export class ResearchClient {
  private client: Client;
  private constructor(client: Client) {
    this.client = client;
  }

  static async connect(url: string, channel: string, name = 'davinci-test-client'): Promise<ResearchClient> {
    const client = new Client({ name, version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { 'x-davinci-channel': channel } } });
    await client.connect(transport);
    return new ResearchClient(client);
  }

  serverInfo() {
    return { server: this.client.getServerVersion(), capabilities: this.client.getServerCapabilities(), instructions: this.client.getInstructions() };
  }

  async listTools() {
    return (await this.client.listTools()).tools;
  }

  async call(name: string, args: unknown): Promise<McpCallOutcome> {
    const started = Date.now();
    try {
      const result = (await this.client.callTool({ name, arguments: args as Record<string, unknown> })) as McpCallOutcome['result'];
      return { ok: !result?.isError, result, latency_ms: Date.now() - started };
    } catch (e) {
      const err = e instanceof McpError ? { code: e.code, message: e.message.replace(/^(MCP error -?\d+: )+/, '') } : { code: -32603, message: e instanceof Error ? e.message : String(e) };
      return { ok: false, error: err, latency_ms: Date.now() - started };
    }
  }

  async close() {
    await this.client.close();
  }
}
