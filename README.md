# 📊 Google Sheets MCP Server

A powerful **Model Context Protocol (MCP)** server that connects any AI assistant to Google Sheets. Read, write, format, and manage your spreadsheets using natural language — no manual API calls, no code changes, no token headaches.

> **Built with Node.js** · Uses Google Sheets API v4 · OAuth 2.0 with automatic token refresh

---

## ✨ Features

| Feature | Description |
|---|---|
| 📖 **Read & Search** | Read any range (with a safe row/size limit) or search a tab for text |
| ✏️ **Write Data** | Overwrite ranges, update several ranges at once, or append rows |
| 🎨 **Format Cells** | Font, size, bold, italic, text and background colour, alignment, wrapping |
| 📋 **Dropdown Validation** | Add and copy dropdown rules |
| 🗂️ **Manage Tabs** | Create, rename and delete tabs, freeze rows and columns |
| 📂 **Drive** | List spreadsheets, create them in a folder, share them |
| 🛡️ **Safety Hints** | Each tool tells the AI client whether it only reads, can destroy data, or contacts other people |
| 🔄 **Auto Token Refresh** | Access tokens refresh automatically, with no manual work |

---

## 🏛️ Architecture Overview

```mermaid
graph LR
    A["🤖 AI Assistant<br/>(Claude, Gemini, etc.)"] -->|MCP Protocol<br/>stdio| B["⚙️ mcp_server.js<br/>(Node.js)"]
    B -->|Google Sheets API v4<br/>OAuth 2.0| C["📊 Google Sheets"]
    B -->|Auto-refresh writes| D[".env File<br/>(tokens stored)"]
    D -->|Reads credentials| B

    style A fill:#6366f1,stroke:#4f46e5,color:#fff
    style B fill:#f59e0b,stroke:#d97706,color:#fff
    style C fill:#10b981,stroke:#059669,color:#fff
    style D fill:#8b5cf6,stroke:#7c3aed,color:#fff
```

**How it works:** Your AI assistant communicates with `mcp_server.js` via the MCP protocol over stdio. The server authenticates with Google using OAuth 2.0 credentials from your `.env` file and executes operations on your Google Sheet. When tokens expire, they are refreshed automatically and saved back to `.env`.

---

## 📁 Project Structure

```
MCP_GOOGLE_SHEET/
├── mcp_server.js          # Starts the MCP server, reads .env, keeps tokens fresh
├── tools.js               # All 19 tool definitions (with safety hints) and their code
├── sheet_helpers.js       # Small pure helpers (tab lookup, A1 quoting, formatting, search)
├── generate_token.js      # One-time OAuth helper — generates initial tokens
├── test/                  # Automated tests (run with: npm test)
├── .env                   # Your credentials & tokens (never committed to git)
├── .env.example           # Template for new users
├── .gitignore             # Ensures .env stays private
├── package.json           # Node.js dependencies and scripts
└── README.md              # This file
```

---

## 🚀 Quick Start

### Prerequisites

- **Node.js** v18 or higher
- A **Google Cloud** account
- A **Google Sheet** you want to control

---

### Step 1: Clone & Install

```bash
git clone https://github.com/Eswarkanakaraj/MCP_GOOGLE_SHEET.git
cd MCP_GOOGLE_SHEET
npm install
```

---

### Step 2: Google Cloud Setup

You need to create OAuth 2.0 credentials in the Google Cloud Console so the server can access your Google Sheets.

#### 2.1 — Create a Google Cloud Project

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Click **Select a Project** → **New Project**.
3. Name it (e.g., `MCP Sheet Sync`) and click **Create**.

#### 2.2 — Enable the Google Sheets API and the Google Drive API

1. In your new project, navigate to **APIs & Services → Library**.
2. Search for **Google Sheets API** and click **Enable**.
3. Search for **Google Drive API** and click **Enable**. (Needed by `list_spreadsheets`, moving a new spreadsheet into a folder, and `share_spreadsheet`.)

#### 2.3 — Configure OAuth Consent Screen

1. Go to **APIs & Services → OAuth Consent Screen**.
2. Select **External** and click **Create**.
3. Fill in the required fields:
   - **App Name**: `MCP Sheet Sync`
   - **User Support Email**: Your email
4. Under **Scopes**, click **Add or Remove Scopes** and add:
   ```
   https://www.googleapis.com/auth/spreadsheets
   https://www.googleapis.com/auth/drive.readonly
   https://www.googleapis.com/auth/drive.file
   ```
   (`generate_token.js` asks Google for these three.)
5. Under **Test Users**, add your own Google email.
6. Click **Save and Continue**.

> **💡 Important:** If you want tokens that never expire, click **PUBLISH APP** on the OAuth Consent Screen to move from "Testing" to "In Production". In Testing mode, refresh tokens expire after 7 days.

#### 2.4 — Create OAuth Client Credentials

1. Go to **APIs & Services → Credentials**.
2. Click **Create Credentials → OAuth client ID**.
3. Application Type: **Web application**.
4. Name: `MCP Sheet Sync Client`.
5. Under **Authorized redirect URIs**, add:
   ```
   http://localhost:3000/oauth2callback
   ```
6. Click **Create**.
7. Copy your **Client ID** and **Client Secret**.

---

### Step 3: Configure `.env`

Create a `.env` file in the project root with your credentials:

```env
client_id=YOUR_CLIENT_ID.apps.googleusercontent.com
client_secret=YOUR_CLIENT_SECRET
sheet_id=YOUR_GOOGLE_SHEET_ID
```

> **💡 How to find your Sheet ID:** Open your Google Sheet in the browser. The URL looks like:
> `https://docs.google.com/spreadsheets/d/`**`1gCZhHSR-WcofTcaf9nbNYLURRmuEGXnj4BzDulHjWAs`**`/edit`
> The bold part is your `sheet_id`.
---

### Step 4: Generate Your Tokens (One-Time Setup)

Run the token generator script:

```bash
node generate_token.js
```

**What happens:**

```mermaid
sequenceDiagram
    participant U as 👤 You
    participant S as 🖥️ generate_token.js
    participant G as 🔐 Google OAuth

    U->>S: Run "node generate_token.js"
    S->>S: Read client_id & client_secret from .env
    S->>U: Print authorization URL in terminal
    U->>G: Click URL → Log in → Click "Allow"
    G->>S: Redirect to localhost:3000 with auth code
    S->>G: Exchange auth code for tokens
    G->>S: Return access_token + refresh_token
    S->>S: Save tokens to .env automatically
    S->>U: Print tokens in terminal ✅
    Note over S: Server shuts down automatically
```

1. The script prints a URL in your terminal.
2. Click the URL (or copy-paste into your browser).
3. Log in with your Google account and click **"Allow"**.
4. The script automatically catches the callback, fetches your tokens, saves them to `.env`, and prints them in the console.
5. **Done!** You never need to run this script again (unless you revoke access).

After running, your `.env` will look like this:

```env
client_id=452139...apps.googleusercontent.com
client_secret=GOCSPX-...
sheet_id=1gCZhHSR-...
refresh_token=1//0gzqB9...
access_token=ya29.a0AQvPy...
```

---

### Step 5: Register the MCP Server

Add the server to your AI assistant's MCP configuration file.

#### For Claude Desktop

Edit `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "GoogleSheetsSync": {
      "command": "node",
      "args": [
        "C:/path/to/MCP_GOOGLE_SHEET/mcp_server.js"
      ]
    }
  }
}
```

#### For Gemini / Antigravity IDE

Edit `mcp_config.json`:

```json
{
  "mcpServers": {
    "GoogleSheetsSync": {
      "command": "node",
      "args": [
        "D:/path/to/MCP_GOOGLE_SHEET/mcp_server.js"
      ]
    }
  }
}
```

> **📌 Note:** Replace the path with the actual absolute path to `mcp_server.js` on your machine.

---

## 🔄 How Automatic Token Refresh Works

This is the key feature that makes this server zero-maintenance after the initial setup.

```mermaid
flowchart TD
    A["AI triggers a tool<br/>(e.g., read_google_sheet)"] --> B{"Is access_token<br/>expired?"}
    B -->|No| C["✅ Execute API call<br/>Return results to AI"]
    B -->|Yes| D["Google OAuth library<br/>uses refresh_token to<br/>get a new access_token"]
    D --> E["🔄 'tokens' event fires<br/>in mcp_server.js"]
    E --> F["New tokens are written<br/>to .env automatically"]
    F --> C

    style A fill:#6366f1,stroke:#4f46e5,color:#fff
    style B fill:#f59e0b,stroke:#d97706,color:#fff
    style C fill:#10b981,stroke:#059669,color:#fff
    style D fill:#ef4444,stroke:#dc2626,color:#fff
    style E fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style F fill:#06b6d4,stroke:#0891b2,color:#fff
```

### What this means for you:

| Scenario | What happens | Action required |
|---|---|---|
| Access token expires (every ~1 hour) | Server silently refreshes it using `refresh_token` and saves the new token to `.env` | **None** ✅ |
| Refresh token is valid | Google issues a new access token whenever needed | **None** ✅ |
| App is published in Google Cloud | Refresh token **never expires** | **None** ✅ |
| App is in Testing mode | Refresh token expires after 7 days | Re-run `node generate_token.js` |
| You revoke access from Google Account | All tokens become invalid | Re-run `node generate_token.js` |

---

## 🧰 Available MCP Tools (19 Total)

If `spreadsheet_id` is left out, every tool uses the default `sheet_id` from your `.env`. Tabs are chosen by **name** (`sheet`); the match ignores upper/lower case and a missing trailing space, and an unknown name returns the list of real tab names.

Each tool also carries **safety hints** that MCP clients can use to decide when to ask you first: *read-only*, *destructive* (overwrites or deletes), or *open-world* (contacts other people).

### 📖 Reading
| Tool | What it does | Notes |
|---|---|---|
| `list_sheets` | Lists the tab names of a spreadsheet | read-only |
| `get_sheet_data` | Reads a range or a whole tab | read-only. Returns at most **200 rows and ~40,000 characters** per call (`max_rows` changes the row limit). When rows are left out, the result gives the exact range for the next chunk |
| `find_in_sheet` | Finds text in a tab and returns cell positions like `C12` | read-only. Options: `column`, `match_case`, `max_results` |
| `list_spreadsheets` | Lists your spreadsheets, optionally in one folder | read-only. Needs the Drive read permission |

### ✏️ Writing
| Tool | What it does | Notes |
|---|---|---|
| `update_cells` | Writes a 2D array into a range | **destructive**: overwrites existing values |
| `batch_update_cells` | Writes several ranges in one call | **destructive** |
| `append_rows` | Adds rows after the last row with data | does not overwrite |
| `clear_range` | Erases the values in a range (formatting stays) | **destructive**. `range` is required, so a whole tab is never cleared by accident |

### 🗂️ Tabs
| Tool | What it does | Notes |
|---|---|---|
| `create_sheet` | Adds a tab | |
| `rename_sheet` | Renames a tab | |
| `delete_sheet` | Deletes a tab and everything in it | **destructive**. You must also pass `confirm_name` equal to the tab name |
| `freeze_panes` | Freezes top rows and/or left columns (`0` = unfreeze) | |

### 🎨 Formatting & validation
| Tool | What it does | Notes |
|---|---|---|
| `format_google_sheet` | Font family, font size, bold, italic, text colour, background colour, alignment, wrapping | Only the options you pass are changed. Colours are hex, like `#FFCC00`. Rows and columns are 0-based |
| `add_dropdown_validation` | Adds a dropdown to a column range | **destructive** (replaces existing validation) |
| `copy_data_validation` | Copies dropdown rules from one range to another | **destructive** |
| `set_value_colors` | Colours a column by cell value (e.g. Pass green, Fail red) | **destructive** (replaces earlier value colours on the same cells) |
| `set_column_widths` | Sets column widths in pixels | |

### 📂 Drive
| Tool | What it does | Notes |
|---|---|---|
| `create_spreadsheet` | Creates a spreadsheet, optionally in a Drive folder | Moving into a folder needs the Drive permission |
| `share_spreadsheet` | Shares a spreadsheet with people and roles | **Sends emails** unless `send_notification` is false. With the default permissions it only works on spreadsheets this server created |

**Example prompts:** *"Find every task about downtime in column B."* · *"Add these two rows to the Tasks tab."* · *"Make row 1 bold with a grey background and freeze it."*

---

## 🧠 How It Actually Works (For Beginners)

If you are completely new to MCP, OAuth, or APIs — this section will explain everything from scratch.

### What is MCP?

**MCP (Model Context Protocol)** is a standard that lets AI assistants (like Claude, Gemini, etc.) call external tools. Think of it like giving your AI a set of superpowers:

```mermaid
graph LR
    A["You say:<br/>'Read my Google Sheet'"] --> B["AI Assistant<br/>(understands your intent)"]
    B --> C["AI calls the tool:<br/>read_google_sheet"]
    C --> D["mcp_server.js<br/>(executes the API call)"]
    D --> E["Google Sheets API<br/>(returns the data)"]
    E --> D
    D --> C
    C --> B
    B --> F["AI replies:<br/>'Here are your 50 rows...'"]

    style A fill:#6366f1,stroke:#4f46e5,color:#fff
    style B fill:#f59e0b,stroke:#d97706,color:#fff
    style C fill:#ec4899,stroke:#db2777,color:#fff
    style D fill:#10b981,stroke:#059669,color:#fff
    style E fill:#06b6d4,stroke:#0891b2,color:#fff
    style F fill:#8b5cf6,stroke:#7c3aed,color:#fff
```

Without MCP, the AI can only chat with you. With MCP, the AI can **do things** — like reading your spreadsheet, updating cells, or creating tabs.

### What is OAuth 2.0?

Google doesn't allow random apps to access your spreadsheets. You need **permission**. OAuth 2.0 is Google's permission system:

| Concept | Real-World Analogy |
|---|---|
| **Client ID** | Your app's ID card — tells Google "who is asking" |
| **Client Secret** | Your app's password — proves it's really your app |
| **Access Token** | A temporary visitor pass — expires every ~1 hour |
| **Refresh Token** | A permanent master key — used to get new visitor passes forever |

### Why Do We Need Two Tokens?

```mermaid
graph TD
    A["🔑 Refresh Token<br/>(permanent master key)"] --> B["Creates new Access Tokens<br/>whenever they expire"]
    B --> C["🎫 Access Token #1<br/>(expires in 1 hour)"]
    B --> D["🎫 Access Token #2<br/>(expires in 1 hour)"]
    B --> E["🎫 Access Token #3<br/>(expires in 1 hour)"]
    B --> F["🎫 ...and so on, forever"]

    C --> G["Used to call Google Sheets API"]
    D --> G
    E --> G

    style A fill:#10b981,stroke:#059669,color:#fff
    style C fill:#f59e0b,stroke:#d97706,color:#fff
    style D fill:#f59e0b,stroke:#d97706,color:#fff
    style E fill:#f59e0b,stroke:#d97706,color:#fff
    style F fill:#94a3b8,stroke:#64748b,color:#fff
    style G fill:#6366f1,stroke:#4f46e5,color:#fff
```

Google intentionally makes access tokens expire quickly for security. If someone steals your access token, it only works for 1 hour. But your refresh token can silently generate new access tokens forever — and our server does this **automatically**.

### What Happens Inside `mcp_server.js`?

Here is the complete lifecycle of a single request:

```mermaid
sequenceDiagram
    participant User as 👤 You (typing in AI chat)
    participant AI as 🤖 AI Assistant
    participant MCP as ⚙️ mcp_server.js
    participant ENV as 📄 .env file
    participant Google as 🌐 Google Sheets API

    User->>AI: "Read row 5 from my Tasks sheet"
    AI->>AI: Understands intent → decides to call read_google_sheet
    AI->>MCP: Tool call: read_google_sheet(range: "Tasks!A5:Z5")

    MCP->>ENV: Read .env → get client_id, client_secret, tokens, sheet_id
    MCP->>MCP: Create OAuth2 client with credentials
    MCP->>Google: GET spreadsheets.values.get("Tasks!A5:Z5")

    alt Access Token is Valid
        Google->>MCP: ✅ Returns row data
    else Access Token Expired
        Google->>MCP: ❌ 401 Unauthorized
        MCP->>Google: Use refresh_token → request new access_token
        Google->>MCP: ✅ New access_token issued
        MCP->>ENV: 💾 Save new access_token to .env
        MCP->>Google: Retry: GET spreadsheets.values.get("Tasks!A5:Z5")
        Google->>MCP: ✅ Returns row data
    end

    MCP->>AI: Return data as JSON
    AI->>User: "Here is row 5: Task ID 105, Module: Auth, Status: Completed..."
```

### What Does Each File Do?

| File | Purpose | When does it run? |
|---|---|---|
| `mcp_server.js` | Starts the server, reads `.env`, keeps tokens fresh, and passes each request to `tools.js` | Runs continuously in the background |
| `tools.js` | The 19 tool definitions and the code behind them | Every time the AI uses a tool |
| `sheet_helpers.js` | Small helper functions (tab lookup, formatting, search) | Used by `tools.js` |
| `generate_token.js` | Helper script. Opens a local web server, redirects you to Google login, catches the callback, saves tokens | **Only once** during initial setup (or if you revoke access) |
| `.env` | Stores your credentials and tokens | Read by both scripts. Updated automatically when tokens refresh |
| `.env.example` | Template showing what keys are needed | Never runs — just a reference for new users |

---

## 🔧 Customization Guide

You can add your own tools. Every tool lives in `tools.js` and has three parts, plus a test.

### Adding a tool

1. **Definition.** Add an entry to `TOOL_DEFINITIONS`: `name`, `description`, `inputSchema`, and `annotations` made with `hints(...)`. Set `readOnly`, `destructive` and `openWorld` honestly, because AI clients use them to decide when to ask you first.
2. **Code.** Add a function with the same name to `HANDLERS`. It receives `(args, { sheets, drive, defaultSpreadsheetId })` and returns `json(...)` or `message(...)`. Throw an `Error` for bad input; the server turns it into a readable error for the AI.
3. **Tab names.** Use `resolveTabTitle(...)` for tools that take an A1 range, and `resolveSheetId(...)` for tools that need the numeric tab ID.
4. **Test.** Add a test to `test/tools.test.js` using the fake Google client in `test/fake_google.js`. It records every call, so the test can check exactly what would be sent to Google.

Run the tests with:

```bash
npm test
```

### More ideas
| Idea | Google API call |
|---|---|
| Insert or delete rows and columns | `batchUpdate` → `insertDimension` / `deleteDimension` |
| Find and replace | `batchUpdate` → `findReplace` |
| Charts | `batchUpdate` → `addChart` |
| Sort a range | `batchUpdate` → `sortRange` |
| Merge cells | `batchUpdate` → `mergeCells` |

> **📖 Reference:** All available operations are documented in the [Google Sheets API Reference](https://developers.google.com/sheets/api/reference/rest).

### Changing the Google API Scope

The scopes are set in `generate_token.js`:

```javascript
scope: [
  'https://www.googleapis.com/auth/spreadsheets',   // read/write sheet cells
  'https://www.googleapis.com/auth/drive.readonly', // list_spreadsheets
  'https://www.googleapis.com/auth/drive.file',     // move/share spreadsheets this server creates
],
```

If a tool needs more (for example `share_spreadsheet` on spreadsheets you created by hand needs the full `https://www.googleapis.com/auth/drive` scope):

1. Enable the API in Google Cloud Console (APIs & Services → Library).
2. Add the scope in `generate_token.js` and in the OAuth Consent Screen.
3. Re-run `node generate_token.js` to get a new token with the new permissions.

---

## 📐 Schema Flexibility

The MCP server is **schema-agnostic** — it does not enforce any specific column layout. This means:

- ✅ You can add, remove, or reorder columns without changing `mcp_server.js`
- ✅ You can have any number of sheet tabs
- ✅ You can use any column as a dropdown
- ✅ Just describe your sheet layout to the AI in your prompt and it adapts

---

## 💡 Prompt Engineering Tips

### 1. Describe Your Layout Once

Give the AI your column mapping so it knows where to write:

> *"My sheet has: Column A = Task ID, Column B = Module, Column C = Description, Column D = Status (dropdown: 'Not Started', 'In Progress', 'Completed'), Column E = Date. Data starts on Row 3."*

### 2. Bulk Insert

> *"Add these 5 tasks starting from the next empty row:*
> *1. Design login page*
> *2. Create user database*
> *3. Set up email templates*
> *4. Write API validation*
> *5. Build logout flow*
> *Mark all as 'Not Started' and use today's date."*

### 3. Format & Style

> *"Format the entire 'Tasks' sheet with font 'Inter'. Then add dropdown validation to Column D with ['Not Started', 'In Progress', 'Completed'] and Column E with ['Pending', 'Verified'] starting from Row 3."*

### 4. Read & Analyze

> *"Read all data from the Tasks sheet and tell me how many tasks are marked as 'Completed'."*

---


> *"Important thing is i use only 10 tools you can add more tools if you want to."*

---

## 🔒 Security

- 🔐 Your `.env` file containing all secrets is listed in `.gitignore` — it is **never** pushed to GitHub
- 🔑 OAuth tokens are stored locally on your machine only
- 🛡️ The server runs locally via stdio — no external network ports are exposed during normal MCP operation
- ♻️ Access tokens expire every hour and are refreshed automatically

---

## 🐛 Troubleshooting

| Problem | Solution |
|---|---|
| `Missing refresh_token or access_token in .env` | Run `node generate_token.js` to generate tokens |
| `Error: invalid_grant` | Your refresh token expired. Re-run `node generate_token.js` |
| `Error: Token has been expired or revoked` | Re-run `node generate_token.js`. Consider publishing your app in Google Cloud to prevent expiry |
| Tokens keep expiring every 7 days | Your Google Cloud app is in "Testing" mode. Go to OAuth Consent Screen → click **PUBLISH APP** |
| `Port 3000 already in use` | Another process is using port 3000. Kill it with `npx kill-port 3000` or close the other terminal |
| `Request had insufficient authentication scopes` | The token was made before the Drive permissions were added. Re-run `node generate_token.js` and approve the new permissions |
| `Sheet tab named '...' not found` | The error lists the real tab names. Copy one of them |
| MCP server not showing in AI assistant | Double-check the path in `mcp_config.json` and restart your AI assistant |

---

## 📄 License

MIT License — feel free to use, modify, and distribute.

---

## 🤝 Contributing

Contributions make the open-source community an amazing place to learn, inspire, and create. Any contributions you make are **greatly appreciated**! 

To contribute to this project, follow the standard **Fork & Pull Request** workflow:

### 1. Fork the Project
Click the **Fork** button at the top-right of this page to create a copy of this repository under your own GitHub account.

### 2. Clone Your Fork
Clone your forked repository to your local machine:
```bash
git clone https://github.com/YOUR_USERNAME/MCP_GOOGLE_SHEET.git
cd MCP_GOOGLE_SHEET
```

### 3. Create a Feature Branch
Create a new branch for your feature or bug fix:
```bash
git checkout -b feature/AmazingFeature
```

### 4. Make Changes & Commit
Implement your feature, write tests if applicable, and commit your changes:
```bash
git commit -m "Add some AmazingFeature"
```

### 5. Push to Your Fork
Push your new branch to your own GitHub repository:
```bash
git push origin feature/AmazingFeature
```

### 6. Open a Pull Request (PR)
Go to the original `Eswarkanakaraj/MCP_GOOGLE_SHEET` repository on GitHub. You will see a banner prompting you to compare and open a **Pull Request**. Submit the PR detailing your changes!

We will review your code, run tests, and merge your contribution as soon as possible! 🚀

---

<p align="center">
  Built with ❤️ by <a href="https://github.com/Eswarkanakaraj">Eswarkanakaraj</a>
</p>