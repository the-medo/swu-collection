import { mcpGuide } from '../../../shared/mcp/publicGuide.ts';
import { injectMetaTags } from './htmlTemplate.ts';

export function isMcpGuidePath(pathname: string) {
  return pathname === '/mcp' || pathname === '/mcp/';
}

// Serve connection instructions before the SPA loads. Never include request or session data.
export async function renderMcpGuidePage(template: string) {
  const { title, description, endpoint, guidePath, directoryPath, projectPath, firstQuestion } =
    mcpGuide;
  const html = await injectMetaTags(template, {
    description,
    'og:title': title,
    'og:description': description,
    'og:url': 'https://swubase.com/mcp',
    'og:type': 'website',
  });
  return html
    .replace(
      '</head>',
      `
      <link rel="alternate" type="text/markdown" href="${guidePath}" title="SWUBase MCP agent guide" />
      <link rel="alternate" type="application/json" href="${directoryPath}" title="SWUBase MCP tools" />
    </head>`,
    )
    .replace(
      '<div id="root"></div>',
      `<div id="root"><noscript>
      <main style="max-width:42rem;margin:auto;padding:2rem;line-height:1.6">
        <h1>SWUBase MCP</h1>
        <p>Model Context Protocol (MCP) lets an AI assistant use tools from SWUBase.</p>
        <ol style="list-style:decimal inside">
          <li>Add <code>${endpoint}</code> as a remote MCP server using Streamable HTTP and OAuth.</li>
          <li>Sign in on SWUBase. Start with card access and check permissions with <code>get_my_mcp_access</code>.</li>
          <li>Try asking “${firstQuestion}”</li>
        </ol>
        <p>Use <code>tools/list</code> for current schemas. Never put tokens in chat or project files.</p>
        <p><a href="${guidePath}">Agent guide</a> · <a href="${directoryPath}">Tools (JSON)</a> · <a href="${projectPath}" download="AGENTS.md">Project rules</a> · <a href="${mcpGuide.workspacePath}">Offline data guide</a></p>
      </main>
    </noscript></div>`,
    );
}
