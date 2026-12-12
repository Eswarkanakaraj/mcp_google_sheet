// Google Sheets MCP server (stdio).
// This file only wires things together: it reads .env, keeps the Google tokens fresh,
// and hands each request to tools.js. Tool definitions and logic live in tools.js;
// pure helpers live in sheet_helpers.js; tests are in test/.

const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { CallToolRequestSchema, ListToolsRequestSchema } = require("@modelcontextprotocol/sdk/types.js");
const { google } = require("googleapis");
const fs = require("fs");
const path = require("path");
const { TOOL_DEFINITIONS, executeTool } = require("./tools");

const ENV_PATH = path.join(__dirname, ".env");

// .env is read on EVERY request, so a token refreshed by another app (e.g. Claude Desktop and
// Claude Code sharing this folder) is picked up without restarting the server.
function loadEnv() {
  const env = {};
  fs.readFileSync(ENV_PATH, "utf-8").split(/\r?\n/).forEach((line) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const eq = line.indexOf("=");
    if (eq < 1) return;
    env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
  });
  return env;
}

// When Google refreshes the access token, save the new one back into .env.
function saveTokens(tokens) {
  let text = fs.readFileSync(ENV_PATH, "utf-8");
  for (const key of ["access_token", "refresh_token"]) {
    if (!tokens[key]) continue;
    const line = new RegExp(`^${key}\\s*=.*$`, "m");
    text = line.test(text) ? text.replace(line, `${key}=${tokens[key]}`) : `${text.replace(/\s*$/, "")}\n${key}=${tokens[key]}\n`;
  }
  fs.writeFileSync(ENV_PATH, text);
}

function createClients(env) {
  const auth = new google.auth.OAuth2(
    env.client_id,
    env.client_secret,
    env.redirect_uris || env.redirect_uri || "http://localhost:3000/oauth2callback",
  );
  auth.on("tokens", saveTokens);
  auth.setCredentials({
    access_token: env.access_token,
    refresh_token: env.refresh_token,
    token_type: "Bearer",
  });
  return {
    sheets: google.sheets({ version: "v4", auth }),
    drive: google.drive({ version: "v3", auth }),
  };
}

const errorResult = (text) => ({ isError: true, content: [{ type: "text", text }] });

const server = new Server(
  { name: "google-sheets-mcp", version: "1.2.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_DEFINITIONS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    if (!fs.existsSync(ENV_PATH)) {
      return errorResult(
        `❌ **Missing .env file**\n\nCreate \`${ENV_PATH.replace(/\\/g, "/")}\` from \`.env.example\` ` +
        `(client_id, client_secret, sheet_id), then run \`node generate_token.js\`.`
      );
    }
    const env = loadEnv();

    if (!env.refresh_token || !env.access_token) {
      return errorResult(`❌ **Google Sheets API Authorization Required**

It looks like you haven't generated your secure Google access tokens yet, or they are missing from your \`.env\` file.

To authorize this server and connect your Google Sheets:
1. Open a terminal in the MCP project directory:
   \`\`\`bash
   cd "${__dirname.replace(/\\/g, "/")}"
   \`\`\`
2. Run the token generator script:
   \`\`\`bash
   node generate_token.js
   \`\`\`
3. Click the authorization link printed in your terminal, log in with your Google account, and click **Allow**.

Once you authorize the application, the tokens will be automatically saved to your \`.env\` file and your AI assistant will start working instantly! 🚀`);
    }

    const { sheets, drive } = createClients(env);
    return await executeTool(request.params.name, request.params.arguments || {}, {
      sheets,
      drive,
      defaultSpreadsheetId: env.sheet_id,
    });
  } catch (error) {
    return errorResult(`Error: ${error.message}`);
  }
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Google Sheets MCP Server running on stdio");
}

run().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
