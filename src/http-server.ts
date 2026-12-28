import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { loadEnvFile } from './utils/env-loader.js';
import { initGeminiClient } from './gemini-client.js';
import { getEnabledToolGroups } from './tools/tool-groups.js';
import { registerQueryTool } from './tools/query.js';
import { registerBrainstormTool } from './tools/brainstorm.js';
import { registerAnalyzeTools } from './tools/analyze.js';
import { registerSummarizeTool } from './tools/summarize.js';
import { registerImageGenTools } from './tools/image-gen.js';
import { registerImageEditTools } from './tools/image-edit.js';
import { registerVideoGenTools } from './tools/video-gen.js';
import { registerCodeExecTools } from './tools/code-exec.js';
import { registerSearchTools } from './tools/search.js';
import { registerStructuredTools } from './tools/structured.js';
import { registerYoutubeTools } from './tools/youtube.js';
import { registerDocumentTools } from './tools/document.js';
import { registerUrlContextTools } from './tools/url-context.js';
import { registerCacheTools } from './tools/cache.js';
import { registerSpeechTools } from './tools/speech.js';
import { registerTokenCountTools } from './tools/token-count.js';
import { registerDeepResearchTools } from './tools/deep-research.js';
import { registerImageAnalyzeTools } from './tools/image-analyze.js';

loadEnvFile();
const token = process.env.MCP_BEARER_TOKEN || '';
if (!token) { console.error('MCP_BEARER_TOKEN is required'); process.exit(1); }
try { await initGeminiClient(); } catch (e) { console.error('Gemini init failed (key may be unset):', e instanceof Error ? e.message : e); }

const REGISTRARS: Record<string, (s: McpServer) => void> = {
  query: registerQueryTool, brainstorm: registerBrainstormTool, analyze: registerAnalyzeTools,
  summarize: registerSummarizeTool, 'image-gen': registerImageGenTools, 'image-edit': registerImageEditTools,
  'video-gen': registerVideoGenTools, 'code-exec': registerCodeExecTools, search: registerSearchTools,
  structured: registerStructuredTools, youtube: registerYoutubeTools, document: registerDocumentTools,
  'url-context': registerUrlContextTools, cache: registerCacheTools, speech: registerSpeechTools,
  'token-count': registerTokenCountTools, 'deep-research': registerDeepResearchTools, 'image-analyze': registerImageAnalyzeTools,
};
function buildServer(): McpServer {
  const server = new McpServer({ name: 'gemini-mcp', version: '0.8.1' }, { capabilities: { tools: {} } });
  const enabled = getEnabledToolGroups();
  for (const [name, fn] of Object.entries(REGISTRARS)) if (enabled.has(name)) fn(server);
  return server;
}
function authed(req: IncomingMessage, url: URL): boolean {
  const h = req.headers.authorization || '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : (url.searchParams.get('token') || '');
  const a = Buffer.from(given); const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/health') { res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify({ok:true, geminiKeyConfigured: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)})); return; }
  if (url.pathname !== '/mcp') { res.writeHead(404); res.end('Not found'); return; }
  if (!authed(req, url)) { res.writeHead(401, {'content-type':'application/json','www-authenticate':'Bearer'}); res.end(JSON.stringify({jsonrpc:'2.0',error:{code:-32001,message:'Unauthorized'},id:null})); return; }
  if (req.method !== 'POST') { res.writeHead(405, {'content-type':'application/json'}); res.end(JSON.stringify({jsonrpc:'2.0',error:{code:-32000,message:'Method not allowed'},id:null})); return; }
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 50000000) { res.writeHead(413); res.end(); return; } }
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { res.writeHead(400); res.end('Bad JSON'); return; }
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close().catch(()=>{}); server.close().catch(()=>{}); });
  try { await server.connect(transport); await transport.handleRequest(req, res, parsed); }
  catch (e) { console.error(e); if (!res.headersSent) { res.writeHead(500, {'content-type':'application/json'}); res.end(JSON.stringify({jsonrpc:'2.0',error:{code:-32603,message:'Internal error'},id:null})); } }
});
const port = Number(process.env.PORT || 3000);
httpServer.listen(port, '0.0.0.0', () => console.error('gemini-mcp HTTP listening on ' + port));
