"use strict";
// Tool definitions (what Claude sees) and tool implementations (what runs).
// executeTool() takes the Google clients as arguments, so tests can pass fake ones.

const {
  DEFAULT_MAX_ROWS,
  MAX_OUTPUT_CHARS,
  valueOr,
  a1,
  columnLetter,
  getSheetIdByName,
  resolveTabTitle,
  resolveSheetId,
  formatTable,
  buildCellFormat,
  findMatches,
  hexToRgb,
} = require("./sheet_helpers");

// ─── Reusable schema pieces ──────────────────────────────────────────────────
const SPREADSHEET_ID = {
  type: "string",
  description: "The spreadsheet ID (from its URL). If omitted, uses the configured default.",
};
const TAB_NAME = {
  type: "string",
  description: "Name of the sheet/tab (e.g., 'Sheet1').",
};
const TAB_NAME_OR_FIRST = {
  type: "string",
  description: "Name of the sheet/tab (e.g., 'Sheet1'). Preferred over sheetId. If both are omitted, the first tab is used.",
};
const TAB_ID = {
  type: "integer",
  description: "Optional numeric tab ID. Use 'sheet' (the tab name) instead when you can.",
};

// Safety hints for the AI client (MCP tool annotations). They tell the client which tools
// only read, which can destroy data, and which reach outside the spreadsheet.
const hints = (title, { readOnly = false, destructive = false, idempotent = false, openWorld = false } = {}) => ({
  title,
  readOnlyHint: readOnly,
  destructiveHint: destructive,
  idempotentHint: idempotent,
  openWorldHint: openWorld,
});

const TOOL_DEFINITIONS = [
  // ── Spreadsheets & Drive ──────────────────────────────────────────────────
  {
    name: "list_spreadsheets",
    description: "Lists spreadsheets in the configured Drive folder or accessible by the user. Needs the Drive read permission (see README).",
    annotations: hints("List spreadsheets", { readOnly: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        folder_id: {
          type: "string",
          description: "Optional Google Drive folder ID to search in. If omitted, searches 'My Drive'.",
        },
      },
    },
  },
  {
    name: "create_spreadsheet",
    description: "Creates a new Google Spreadsheet, optionally inside a specific Drive folder.",
    annotations: hints("Create spreadsheet"),
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The desired title for the spreadsheet. Example: 'Quarterly Report Q4'." },
        folder_id: { type: "string", description: "Optional Google Drive folder ID where the spreadsheet should be created." },
      },
      required: ["title"],
    },
  },
  {
    name: "share_spreadsheet",
    description: "Shares a spreadsheet with specified users/emails and roles. SENDS EMAIL notifications to those people unless send_notification is false. Ask the user before calling.",
    annotations: hints("Share spreadsheet", { openWorld: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        recipients: {
          type: "array",
          items: {
            type: "object",
            properties: {
              email_address: { type: "string", description: "Email address to share with." },
              role: { type: "string", description: "Role: reader, commenter, writer." },
            },
            required: ["email_address", "role"],
          },
        },
        send_notification: { type: "boolean", description: "Send email notification. Default is True." },
      },
      required: ["recipients"],
    },
  },

  // ── Tabs ──────────────────────────────────────────────────────────────────
  {
    name: "list_sheets",
    description: "Lists all sheet/tab names within a spreadsheet.",
    annotations: hints("List tabs", { readOnly: true, idempotent: true }),
    inputSchema: { type: "object", properties: { spreadsheet_id: SPREADSHEET_ID } },
  },
  {
    name: "create_sheet",
    description: "Adds a new sheet/tab to a spreadsheet.",
    annotations: hints("Create tab"),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        title: { type: "string", description: "Name for the new sheet/tab." },
      },
      required: ["title"],
    },
  },
  {
    name: "rename_sheet",
    description: "Renames a sheet/tab.",
    annotations: hints("Rename tab", { idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: { type: "string", description: "Current name of the tab." },
        new_title: { type: "string", description: "The new name for the tab." },
      },
      required: ["sheet", "new_title"],
    },
  },
  {
    name: "delete_sheet",
    description: "PERMANENTLY deletes a sheet/tab and everything in it. To prevent accidents you must pass confirm_name equal to the tab name. Ask the user before calling.",
    annotations: hints("Delete tab", { destructive: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: { type: "string", description: "Name of the tab to delete." },
        confirm_name: { type: "string", description: "Must be exactly the same as 'sheet'. Proves the delete is intended." },
      },
      required: ["sheet", "confirm_name"],
    },
  },
  {
    name: "freeze_panes",
    description: "Freezes the top rows and/or left columns of a tab so they stay visible while scrolling.",
    annotations: hints("Freeze rows/columns", { idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME_OR_FIRST,
        sheetId: TAB_ID,
        rows: { type: "integer", description: "Number of top rows to freeze (0 = unfreeze rows)." },
        columns: { type: "integer", description: "Number of left columns to freeze (0 = unfreeze columns)." },
      },
    },
  },

  // ── Reading ───────────────────────────────────────────────────────────────
  {
    name: "get_sheet_data",
    description: "Reads data from a range in a sheet/tab. Returns at most 200 rows and about 40,000 characters per call; when rows are left out, the result gives the range for the next chunk.",
    annotations: hints("Read cells", { readOnly: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME,
        range: { type: "string", description: "Optional A1 notation (e.g., 'A1:C10'). If omitted, reads the whole tab." },
        include_grid_data: { type: "boolean", description: "If True, returns full grid data including formatting/metadata. Default is False." },
        max_rows: {
          type: "integer",
          description: "Maximum rows to return (default 200; 0 = no row limit). Output is also capped at about 40,000 characters per call. When rows are left out, the result says so and gives the range for the next chunk.",
        },
      },
      required: ["sheet"],
    },
  },
  {
    name: "find_in_sheet",
    description: "Searches a tab for text (substring match) and returns the matching cells with their A1 position (e.g. 'C12'), so you do not have to read the whole tab.",
    annotations: hints("Search cells", { readOnly: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME,
        query: { type: "string", description: "Text to look for." },
        column: { type: "string", description: "Optional column letter to search only that column (e.g., 'C')." },
        match_case: { type: "boolean", description: "Case-sensitive search. Default is False." },
        max_results: { type: "integer", description: "Maximum matches to return (default 50)." },
      },
      required: ["sheet", "query"],
    },
  },

  // ── Writing ───────────────────────────────────────────────────────────────
  {
    name: "update_cells",
    description: "Writes data to a specific range. Overwrites existing data.",
    annotations: hints("Overwrite cells", { destructive: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME,
        range: { type: "string", description: "A1 notation range to write to (e.g., 'A1:C3')." },
        data: {
          type: "array",
          items: { type: "array", items: { type: "string" } },
          description: "2D array of values to write. Example: [['1', '2', '3'], ['a', 'b', 'c']]",
        },
      },
      required: ["sheet", "range", "data"],
    },
  },
  {
    name: "batch_update_cells",
    description: "Updates multiple ranges in one API call. Overwrites existing data in those ranges.",
    annotations: hints("Overwrite several ranges", { destructive: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: { type: "string", description: "Name of the sheet/tab." },
        ranges: {
          type: "object",
          description: "Dictionary mapping range strings (A1 notation) to 2D arrays of values. Example: { 'A1:B2': [[1, 2], [3, 4]] }",
        },
      },
      required: ["sheet", "ranges"],
    },
  },
  {
    name: "append_rows",
    description: "Adds rows after the last row that has data in a tab. Does not overwrite anything.",
    annotations: hints("Append rows"),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME,
        data: {
          type: "array",
          items: { type: "array", items: { type: "string" } },
          description: "Rows to add, as a 2D array. Example: [['Task 1', 'Pending'], ['Task 2', 'Done']]",
        },
        range: { type: "string", description: "Optional A1 start of the table to append to (default 'A1', i.e. the first table in the tab)." },
      },
      required: ["sheet", "data"],
    },
  },
  {
    name: "clear_range",
    description: "Erases the values in a range (formatting is kept). Cannot be undone through this server. Ask the user before calling.",
    annotations: hints("Clear cells", { destructive: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME,
        range: { type: "string", description: "A1 range to clear (e.g., 'A2:F50'). Required, so a whole tab is never cleared by accident." },
      },
      required: ["sheet", "range"],
    },
  },

  // ── Formatting & validation ───────────────────────────────────────────────
  {
    name: "format_google_sheet",
    description: "Formats a block of cells: font, size, bold, italic, text colour, background colour, alignment, wrapping. Only the options you pass are changed.",
    annotations: hints("Format cells", { idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME_OR_FIRST,
        sheetId: TAB_ID,
        fontFamily: { type: "string", description: "The font family name to apply. e.g., 'Times New Roman'" },
        fontSize: { type: "number", description: "Font size in points, e.g. 11." },
        bold: { type: "boolean", description: "Make text bold (true) or not bold (false)." },
        italic: { type: "boolean", description: "Make text italic (true) or not italic (false)." },
        textColor: { type: "string", description: "Text colour as hex, e.g. '#B91C1C'." },
        backgroundColor: { type: "string", description: "Cell background colour as hex, e.g. '#FFF3CD'." },
        horizontalAlignment: { type: "string", description: "LEFT, CENTER or RIGHT." },
        wrapText: { type: "boolean", description: "true = wrap long text inside the cell, false = clip it." },
        startRowIndex: { type: "integer", description: "Starting row index (0-based). Default is 0." },
        endRowIndex: { type: "integer", description: "Ending row index (exclusive). Default is 1000." },
        startColumnIndex: { type: "integer", description: "Starting column index. Default is 0." },
        endColumnIndex: { type: "integer", description: "Ending column index. Default is 26." },
      },
    },
  },
  {
    name: "add_dropdown_validation",
    description: "Applies data validation dropdown rules to a specific column range in Google Sheets. Replaces any validation already in those cells.",
    annotations: hints("Add dropdown", { destructive: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME_OR_FIRST,
        sheetId: TAB_ID,
        startRowIndex: { type: "integer", description: "Starting row index (0-based). Default is 2 (Row 3)." },
        endRowIndex: { type: "integer", description: "Ending row index. Default is 1000." },
        columnIndex: { type: "integer", description: "The 0-based column index to apply validation to (e.g., 3 for Column D)." },
        options: {
          type: "array",
          items: { type: "string" },
          description: "Array of allowed string options. Example: ['Completed', 'Pending', 'In Progress']",
        },
      },
      required: ["columnIndex", "options"],
    },
  },
  {
    name: "copy_data_validation",
    description: "Copies data validation rules from a source range to a destination range. Replaces validation already in the destination.",
    annotations: hints("Copy dropdown rules", { destructive: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME_OR_FIRST,
        sheetId: TAB_ID,
        startRowIndex: { type: "integer", description: "Source start row index (0-based)." },
        endRowIndex: { type: "integer", description: "Source end row index (0-based)." },
        startColumnIndex: { type: "integer", description: "Source start column index (0-based)." },
        endColumnIndex: { type: "integer", description: "Source end column index (0-based)." },
        dstStartRowIndex: { type: "integer", description: "Destination start row index (0-based)." },
        dstEndRowIndex: { type: "integer", description: "Destination end row index (0-based)." },
        dstStartColumnIndex: { type: "integer", description: "Destination start column index (0-based)." },
        dstEndColumnIndex: { type: "integer", description: "Destination end column index (0-based)." },
      },
      required: [
        "startRowIndex", "endRowIndex", "startColumnIndex", "endColumnIndex",
        "dstStartRowIndex", "dstEndRowIndex", "dstStartColumnIndex", "dstEndColumnIndex",
      ],
    },
  },
  {
    name: "set_column_widths",
    description: "Sets the width in pixels of one or more columns of a tab.",
    annotations: hints("Set column widths", { idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME_OR_FIRST,
        sheetId: TAB_ID,
        startColumnIndex: { type: "integer", description: "0-based index of the first column. Default 0 (column A)." },
        widths: {
          type: "array",
          items: { type: "integer" },
          description: "One width in pixels per column, starting at startColumnIndex. Example: [50, 150, 320].",
        },
      },
      required: ["widths"],
    },
  },
  {
    name: "set_value_colors",
    description: "Colours the cells of one column by their value (conditional formatting), e.g. Pass = green, Fail = red. The colour follows the value when it changes. Replaces the value colours set earlier on the same cells.",
    annotations: hints("Colour by value", { destructive: true, idempotent: true }),
    inputSchema: {
      type: "object",
      properties: {
        spreadsheet_id: SPREADSHEET_ID,
        sheet: TAB_NAME_OR_FIRST,
        sheetId: TAB_ID,
        columnIndex: { type: "integer", description: "0-based column index (e.g. 5 for column F)." },
        startRowIndex: { type: "integer", description: "Starting row index (0-based). Default is 1 (Row 2)." },
        endRowIndex: { type: "integer", description: "Ending row index (exclusive). Default is 1000." },
        colors: {
          type: "array",
          items: {
            type: "object",
            properties: {
              value: { type: "string", description: "Cell text to match exactly." },
              backgroundColor: { type: "string", description: "Hex, e.g. '#D1FAE5'." },
              textColor: { type: "string", description: "Hex, e.g. '#065F46'." },
            },
            required: ["value", "backgroundColor"],
          },
          description: "One entry per value.",
        },
      },
      required: ["columnIndex", "colors"],
    },
  },
];

// ─── Implementations ─────────────────────────────────────────────────────────
const json = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const message = (text) => ({ content: [{ type: "text", text }] });

// Throws a readable error when a required argument is missing.
function need(args, names) {
  for (const name of names) {
    const value = args[name];
    if (value === undefined || value === null || value === "") {
      throw new Error(`'${name}' is required.`);
    }
  }
}

function needRows(value, name) {
  if (!Array.isArray(value) || !value.every(Array.isArray)) {
    throw new Error(`'${name}' must be a 2D array, e.g. [["a","b"],["c","d"]].`);
  }
}

const HANDLERS = {
  async list_spreadsheets(args, { drive }) {
    let q = "mimeType = 'application/vnd.google-apps.spreadsheet'";
    if (args.folder_id) q += ` and '${args.folder_id}' in parents`;
    const res = await drive.files.list({ q, fields: "files(id, name)" });
    return json((res.data.files || []).map((f) => ({ id: f.id, title: f.name })));
  },

  async create_spreadsheet(args, { sheets, drive }) {
    need(args, ["title"]);
    const res = await sheets.spreadsheets.create({ resource: { properties: { title: args.title } } });
    const spreadsheetId = res.data.spreadsheetId;
    if (args.folder_id) {
      // Move the new file into the requested folder.
      await drive.files.update({ fileId: spreadsheetId, addParents: args.folder_id, fields: "id, parents" });
    }
    return json({
      spreadsheetId,
      title: args.title,
      folder: args.folder_id || "Root",
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    });
  },

  async share_spreadsheet(args, { drive, defaultSpreadsheetId }) {
    need(args, ["recipients"]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sendNotification = args.send_notification !== false;
    const success = [];
    const failed = [];
    for (const r of args.recipients) {
      try {
        await drive.permissions.create({
          fileId: spreadsheetId,
          sendNotificationEmail: sendNotification,
          resource: { role: r.role, type: "user", emailAddress: r.email_address },
        });
        success.push({ email: r.email_address, role: r.role });
      } catch (e) {
        failed.push({ email: r.email_address, error: e.message });
      }
    }
    return json({ success, failed });
  },

  async list_sheets(args, { sheets, defaultSpreadsheetId }) {
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const res = await sheets.spreadsheets.get({ spreadsheetId });
    return json((res.data.sheets || []).map((s) => s.properties.title));
  },

  async create_sheet(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["title"]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const res = await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: { requests: [{ addSheet: { properties: { title: args.title } } }] },
    });
    return json(res.data.replies[0].addSheet.properties);
  },

  async rename_sheet(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet", "new_title"]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await getSheetIdByName(sheets, spreadsheetId, args.sheet);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: {
        requests: [{ updateSheetProperties: { properties: { sheetId, title: args.new_title }, fields: "title" } }],
      },
    });
    return message(`Success! Renamed '${args.sheet}' to '${args.new_title}'.`);
  },

  async delete_sheet(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet", "confirm_name"]);
    if (args.confirm_name !== args.sheet) {
      throw new Error(`Not deleted: confirm_name ('${args.confirm_name}') must be exactly the same as sheet ('${args.sheet}').`);
    }
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await getSheetIdByName(sheets, spreadsheetId, args.sheet);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: { requests: [{ deleteSheet: { sheetId } }] },
    });
    return message(`Deleted tab '${args.sheet}'.`);
  },

  async freeze_panes(args, { sheets, defaultSpreadsheetId }) {
    const rows = args.rows;
    const columns = args.columns;
    if ((rows === undefined || rows === null) && (columns === undefined || columns === null)) {
      throw new Error("Give 'rows' and/or 'columns' (use 0 to unfreeze).");
    }
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await resolveSheetId(sheets, spreadsheetId, args);

    const gridProperties = {};
    const fields = [];
    if (rows !== undefined && rows !== null) {
      gridProperties.frozenRowCount = rows;
      fields.push("gridProperties.frozenRowCount");
    }
    if (columns !== undefined && columns !== null) {
      gridProperties.frozenColumnCount = columns;
      fields.push("gridProperties.frozenColumnCount");
    }
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: {
        requests: [{ updateSheetProperties: { properties: { sheetId, gridProperties }, fields: fields.join(",") } }],
      },
    });
    return message("Success! Frozen rows/columns updated.");
  },

  async get_sheet_data(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet"]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const tab = await resolveTabTitle(sheets, spreadsheetId, args.sheet);
    const rangeString = a1(tab, args.range);

    if (args.include_grid_data) {
      const res = await sheets.spreadsheets.get({ spreadsheetId, ranges: [rangeString], includeGridData: true });
      return json(res.data);
    }

    const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: rangeString });

    // Cap the rows returned so one big tab cannot overflow the AI's context.
    const maxRows = args.max_rows === undefined ? DEFAULT_MAX_ROWS : Number(args.max_rows);
    const allRows = res.data.values || [];
    let rows = maxRows > 0 ? allRows.slice(0, maxRows) : allRows;

    // Size cap: keep whole rows until the character budget is used (always at least one row).
    let used = 0;
    let keep = 0;
    for (const row of rows) {
      const len = JSON.stringify(row).length + 2;
      if (keep > 0 && used + len > MAX_OUTPUT_CHARS) break;
      used += len;
      keep++;
    }
    rows = rows.slice(0, keep);
    const truncated = rows.length < allRows.length;

    const meta = {
      range: res.data.range,
      total_rows: allRows.length,
      returned_rows: rows.length,
      truncated,
    };
    if (truncated) {
      // Work out where the next chunk starts, from the range Google actually read.
      const a1Part = String(res.data.range || "").split("!").pop();
      const m = a1Part.match(/^([A-Z]+)(\d+)(?::([A-Z]+)\d+)?$/i);
      const firstRow = m ? parseInt(m[2], 10) : 1;
      const startCol = m ? m[1].toUpperCase() : "A";
      const endCol = m && m[3] ? m[3].toUpperCase() : startCol;
      const nextRow = firstRow + rows.length;
      meta.note =
        `Showing ${rows.length} of ${allRows.length} rows (stopped at the row/size limit). ` +
        `Read the next rows with range '${startCol}${nextRow}:${endCol}${nextRow + rows.length - 1}'` +
        ` (rows are numbered from the sheet, so the next chunk starts at sheet row ${nextRow}).`;
    }
    return message(formatTable(meta, rows));
  },

  async find_in_sheet(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet", "query"]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const tab = await resolveTabTitle(sheets, spreadsheetId, args.sheet);
    const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: a1(tab) });
    const { matches, total } = findMatches(res.data.values || [], args.query, {
      matchCase: args.match_case === true,
      column: args.column,
      maxResults: valueOr(args.max_results, 50),
      firstRow: 1,
    });
    return json({
      query: args.query,
      total_matches: total,
      returned: matches.length,
      matches,
    });
  },

  async update_cells(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet", "range"]);
    needRows(args.data, "data");
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const tab = await resolveTabTitle(sheets, spreadsheetId, args.sheet);
    const res = await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: a1(tab, args.range),
      valueInputOption: "USER_ENTERED",
      resource: { values: args.data },
    });
    return json(res.data);
  },

  async batch_update_cells(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet"]);
    if (!args.ranges || typeof args.ranges !== "object" || Array.isArray(args.ranges)) {
      throw new Error("'ranges' must be an object mapping A1 ranges to 2D arrays.");
    }
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const tab = await resolveTabTitle(sheets, spreadsheetId, args.sheet);
    const data = Object.keys(args.ranges).map((r) => {
      needRows(args.ranges[r], `ranges['${r}']`);
      return { range: a1(tab, r), values: args.ranges[r] };
    });
    const res = await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      resource: { valueInputOption: "USER_ENTERED", data },
    });
    return json(res.data);
  },

  async append_rows(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet"]);
    needRows(args.data, "data");
    if (args.data.length === 0) throw new Error("'data' must contain at least one row.");
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const tab = await resolveTabTitle(sheets, spreadsheetId, args.sheet);
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: a1(tab, args.range || "A1"),
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      resource: { values: args.data },
    });
    return json(res.data.updates || res.data);
  },

  async clear_range(args, { sheets, defaultSpreadsheetId }) {
    need(args, ["sheet", "range"]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const tab = await resolveTabTitle(sheets, spreadsheetId, args.sheet);
    const res = await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: a1(tab, args.range),
    });
    return message(`Cleared ${res.data.clearedRange || args.range}.`);
  },

  async format_google_sheet(args, { sheets, defaultSpreadsheetId }) {
    const { userEnteredFormat, fields } = buildCellFormat(args);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await resolveSheetId(sheets, spreadsheetId, args);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: {
        requests: [{
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: valueOr(args.startRowIndex, 0),
              endRowIndex: valueOr(args.endRowIndex, 1000),
              startColumnIndex: valueOr(args.startColumnIndex, 0),
              endColumnIndex: valueOr(args.endColumnIndex, 26),
            },
            cell: { userEnteredFormat },
            fields,
          },
        }],
      },
    });
    return message("Success! Formatting applied to sheet.");
  },

  async add_dropdown_validation(args, { sheets, defaultSpreadsheetId }) {
    const colIndex = args.columnIndex;
    const options = args.options;
    if (!Number.isInteger(colIndex) || colIndex < 0) {
      throw new Error("columnIndex is required and must be a 0-based integer (e.g. 3 for column D).");
    }
    if (!Array.isArray(options) || options.length === 0) {
      throw new Error("options is required and must be a non-empty array of strings.");
    }
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await resolveSheetId(sheets, spreadsheetId, args);

    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: {
        requests: [{
          setDataValidation: {
            range: {
              sheetId,
              startRowIndex: valueOr(args.startRowIndex, 2),
              endRowIndex: valueOr(args.endRowIndex, 1000),
              startColumnIndex: colIndex,
              endColumnIndex: colIndex + 1,
            },
            rule: {
              condition: { type: "ONE_OF_LIST", values: options.map((opt) => ({ userEnteredValue: opt })) },
              showCustomUi: true,
              strict: false,
            },
          },
        }],
      },
    });
    return message(`Success! Dropdown validation rules applied to column index ${colIndex} (column ${columnLetter(colIndex)}).`);
  },

  async copy_data_validation(args, { sheets, defaultSpreadsheetId }) {
    need(args, [
      "startRowIndex", "endRowIndex", "startColumnIndex", "endColumnIndex",
      "dstStartRowIndex", "dstEndRowIndex", "dstStartColumnIndex", "dstEndColumnIndex",
    ]);
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await resolveSheetId(sheets, spreadsheetId, args);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: {
        requests: [{
          copyPaste: {
            source: {
              sheetId,
              startRowIndex: args.startRowIndex,
              endRowIndex: args.endRowIndex,
              startColumnIndex: args.startColumnIndex,
              endColumnIndex: args.endColumnIndex,
            },
            destination: {
              sheetId,
              startRowIndex: args.dstStartRowIndex,
              endRowIndex: args.dstEndRowIndex,
              startColumnIndex: args.dstStartColumnIndex,
              endColumnIndex: args.dstEndColumnIndex,
            },
            pasteType: "PASTE_DATA_VALIDATION",
            pasteOrientation: "NORMAL",
          },
        }],
      },
    });
    return message("Success! Data validation copied successfully.");
  },
  async set_column_widths(args, { sheets, defaultSpreadsheetId }) {
    const widths = args.widths;
    const start = valueOr(args.startColumnIndex, 0);
    if (!Array.isArray(widths) || !widths.length || !widths.every((w) => Number.isInteger(w) && w > 0)) {
      throw new Error("widths is required and must be a non-empty array of positive whole numbers (pixels).");
    }
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await resolveSheetId(sheets, spreadsheetId, args);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      resource: {
        requests: widths.map((pixelSize, i) => ({
          updateDimensionProperties: {
            range: { sheetId, dimension: "COLUMNS", startIndex: start + i, endIndex: start + i + 1 },
            properties: { pixelSize },
            fields: "pixelSize",
          },
        })),
      },
    });
    return message(`Success! Width set for ${widths.length} column(s) from column ${columnLetter(start)}.`);
  },

  async set_value_colors(args, { sheets, defaultSpreadsheetId }) {
    const col = args.columnIndex;
    if (!Number.isInteger(col) || col < 0) {
      throw new Error("columnIndex is required and must be a 0-based integer (e.g. 5 for column F).");
    }
    if (!Array.isArray(args.colors) || !args.colors.length || !args.colors.every((c) => c && c.value && c.backgroundColor)) {
      throw new Error("colors is required: a non-empty array of { value, backgroundColor, textColor? }.");
    }
    const spreadsheetId = args.spreadsheet_id || defaultSpreadsheetId;
    const sheetId = await resolveSheetId(sheets, spreadsheetId, args);
    const range = {
      sheetId,
      startRowIndex: valueOr(args.startRowIndex, 1),
      endRowIndex: valueOr(args.endRowIndex, 1000),
      startColumnIndex: col,
      endColumnIndex: col + 1,
    };
    // Build the new rules first, so a bad colour stops the call before anything is removed.
    const added = args.colors.map((c, index) => {
      const format = { backgroundColor: hexToRgb(c.backgroundColor) };
      if (c.textColor) format.textFormat = { foregroundColor: hexToRgb(c.textColor) };
      return {
        addConditionalFormatRule: {
          index,
          rule: {
            ranges: [range],
            booleanRule: { condition: { type: "TEXT_EQ", values: [{ userEnteredValue: String(c.value) }] }, format },
          },
        },
      };
    });

    // Rules this tool set earlier on exactly these cells are removed, highest index first so the others keep theirs.
    const doc = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "sheets(properties.sheetId,conditionalFormats)",
    });
    const tab = (doc.data.sheets || []).find((s) => s.properties.sheetId === sheetId);
    const sameCells = (r) => ["startRowIndex", "endRowIndex", "startColumnIndex", "endColumnIndex"]
      .every((k) => (r[k] || 0) === range[k]);
    const removed = ((tab && tab.conditionalFormats) || [])
      .map((rule, index) => ({ rule, index }))
      .filter(({ rule }) => rule.booleanRule && rule.booleanRule.condition.type === "TEXT_EQ"
        && (rule.ranges || []).length === 1 && sameCells(rule.ranges[0]))
      .map(({ index }) => ({ deleteConditionalFormatRule: { sheetId, index } }))
      .reverse();

    await sheets.spreadsheets.batchUpdate({ spreadsheetId, resource: { requests: [...removed, ...added] } });
    return message(`Success! ${added.length} value colour(s) set on column ${columnLetter(col)}.`);
  },
};

// ctx = { sheets, drive, defaultSpreadsheetId }
async function executeTool(name, args, ctx) {
  const handler = Object.prototype.hasOwnProperty.call(HANDLERS, name) ? HANDLERS[name] : null;
  if (!handler) throw new Error(`Tool '${name}' not found`);
  return handler(args || {}, ctx);
}

module.exports = { TOOL_DEFINITIONS, executeTool };
