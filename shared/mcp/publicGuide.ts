// Public connection instructions shared by the app and the HTML served to non-JS readers.
export const mcpGuide = {
  title: 'SWUBase MCP – Connect an AI agent to Star Wars Unlimited',
  description:
    'Connect an AI assistant to SWUBase. Compare decklists, plan trades and explore the MCP tools, their inputs and your permissions.',
  endpoint: 'https://mcp.swubase.com/mcp',
  guidePath: '/mcp/guide.md',
  projectPath: '/mcp/project-rules.md',
  directoryPath: '/mcp/tools.json',
  firstQuestion: 'Which 2-cost red event can remove two upgrades from one unit?',
} as const;
