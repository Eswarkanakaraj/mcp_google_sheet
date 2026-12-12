"use strict";
// Small, pure helpers used by tools.js. No network and no file access here,
// so everything in this file can be unit-tested (see test/).

// get_sheet_data returns at most this many rows unless max_rows says otherwise...
const DEFAULT_MAX_ROWS = 200;
// ...and never more than about this many characters in one call, because wide tabs
// (long text in many columns) overflow the AI's context long before 200 rows.
const MAX_OUTPUT_CHARS = 40000;

// Returns `value`, or `fallback` only when value is missing. Unlike `value || fallback`,
// a real 0 is kept (row/column index 0 is valid).
const valueOr = (value, fallback) => (value === undefined || value === null ? fallback : value);

// "Sheet name" + optional range -> A1 string. Single quotes inside a tab name are doubled,
// which is how Google expects them: My Tab's -> 'My Tab''s'!A1:B2
function a1(sheetName, range) {
  const quoted = `'${String(sheetName).replace(/'/g, "''")}'`;
  return range ? `${quoted}!${range}` : quoted;
}

// 0 -> "A", 25 -> "Z", 26 -> "AA"
function columnLetter(index) {
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// "A" -> 0, "Z" -> 25, "AA" -> 26
function columnIndex(letters) {
  let col = 0;
  for (const ch of String(letters).toUpperCase()) {
    if (ch < "A" || ch > "Z") throw new Error(`'${letters}' is not a valid column letter (use A, B, ... AA).`);
    col = col * 26 + (ch.charCodeAt(0) - 64);
  }
  return col - 1;
}

// Finds a tab by name (case-insensitive) and returns its { sheetId, title }.
// If there is no exact match, a match that only differs by leading/trailing spaces is accepted
// when it is unambiguous. Otherwise the error lists the real tab names.
async function findTab(sheetsClient, spreadsheetId, sheetName) {
  const doc = await sheetsClient.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties(sheetId,title)",
  });
  const tabs = doc.data.sheets || [];
  const wanted = String(sheetName).toLowerCase();

  let found = tabs.find((s) => s.properties.title.toLowerCase() === wanted);
  if (!found) {
    const loose = tabs.filter((s) => s.properties.title.trim().toLowerCase() === wanted.trim());
    if (loose.length === 1) found = loose[0];
  }
  if (!found) {
    const names = tabs.map((s) => `'${s.properties.title}'`).join(", ");
    throw new Error(`Sheet tab named '${sheetName}' not found in spreadsheet '${spreadsheetId}'. Tabs: ${names}`);
  }
  return found.properties;
}

async function getSheetIdByName(sheetsClient, spreadsheetId, sheetName) {
  return (await findTab(sheetsClient, spreadsheetId, sheetName)).sheetId;
}

// The tab's exact title as Google knows it. Tools that build A1 ranges use this, so a name typed
// without the trailing space of "My Tab " (or in the wrong case) still reaches the right tab.
async function resolveTabTitle(sheetsClient, spreadsheetId, sheetName) {
  return (await findTab(sheetsClient, spreadsheetId, sheetName)).title;
}

// Decides which tab a tool should act on.
// Preferred: the tab NAME (args.sheet). Still supported: the numeric args.sheetId.
// If neither is given, the first tab is used (not "sheetId 0", which may not exist).
async function resolveSheetId(sheetsClient, spreadsheetId, args) {
  if (args.sheet) return getSheetIdByName(sheetsClient, spreadsheetId, args.sheet);
  if (args.sheetId !== undefined && args.sheetId !== null) return args.sheetId;
  const doc = await sheetsClient.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties.sheetId",
  });
  return doc.data.sheets[0].properties.sheetId;
}

// JSON for a table: one row per line, no per-cell indentation (far fewer tokens than pretty-print).
function formatTable(meta, values) {
  return JSON.stringify(meta).slice(0, -1) +
    ',"values":[\n' + values.map((row) => JSON.stringify(row)).join(",\n") + "\n]}";
}

// "#RRGGBB", "RRGGBB" or "#RGB" -> { red, green, blue } with values 0..1, as Google expects.
function hexToRgb(hex) {
  let h = String(hex).trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) {
    throw new Error(`'${hex}' is not a valid colour. Use a hex value such as '#FFCC00'.`);
  }
  return {
    red: parseInt(h.slice(0, 2), 16) / 255,
    green: parseInt(h.slice(2, 4), 16) / 255,
    blue: parseInt(h.slice(4, 6), 16) / 255,
  };
}

// Builds the cell format and the exact `fields` mask for a repeatCell request.
// Only the options that were passed are written, so everything else in the cells is left alone.
function buildCellFormat(args) {
  const format = {};
  const fields = [];
  const text = {};

  if (args.fontFamily) {
    text.fontFamily = args.fontFamily;
    fields.push("userEnteredFormat.textFormat.fontFamily");
  }
  if (args.fontSize !== undefined && args.fontSize !== null) {
    const size = Number(args.fontSize);
    if (!(size > 0)) throw new Error("fontSize must be a positive number (e.g. 11).");
    text.fontSize = size;
    fields.push("userEnteredFormat.textFormat.fontSize");
  }
  if (typeof args.bold === "boolean") {
    text.bold = args.bold;
    fields.push("userEnteredFormat.textFormat.bold");
  }
  if (typeof args.italic === "boolean") {
    text.italic = args.italic;
    fields.push("userEnteredFormat.textFormat.italic");
  }
  if (args.textColor) {
    text.foregroundColor = hexToRgb(args.textColor);
    fields.push("userEnteredFormat.textFormat.foregroundColor");
  }
  if (Object.keys(text).length) format.textFormat = text;

  if (args.backgroundColor) {
    format.backgroundColor = hexToRgb(args.backgroundColor);
    fields.push("userEnteredFormat.backgroundColor");
  }
  if (args.horizontalAlignment) {
    const align = String(args.horizontalAlignment).toUpperCase();
    if (!["LEFT", "CENTER", "RIGHT"].includes(align)) {
      throw new Error("horizontalAlignment must be LEFT, CENTER or RIGHT.");
    }
    format.horizontalAlignment = align;
    fields.push("userEnteredFormat.horizontalAlignment");
  }
  if (typeof args.wrapText === "boolean") {
    format.wrapStrategy = args.wrapText ? "WRAP" : "CLIP";
    fields.push("userEnteredFormat.wrapStrategy");
  }

  if (!fields.length) {
    throw new Error(
      "Give at least one style option: fontFamily, fontSize, bold, italic, textColor, " +
      "backgroundColor, horizontalAlignment or wrapText."
    );
  }
  return { userEnteredFormat: format, fields: fields.join(",") };
}

// Searches a 2D array of cell values for `query` (substring match).
// `firstRow` is the sheet row number of rows[0], so results carry real sheet coordinates (e.g. "C12").
function findMatches(rows, query, { matchCase = false, column, maxResults = 50, firstRow = 1 } = {}) {
  const needle = matchCase ? String(query) : String(query).toLowerCase();
  const onlyColumn =
    column === undefined || column === null || column === ""
      ? null
      : typeof column === "number" ? column : columnIndex(column);

  const matches = [];
  let total = 0;
  rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (onlyColumn !== null && c !== onlyColumn) return;
      const text = String(cell);
      const haystack = matchCase ? text : text.toLowerCase();
      if (!haystack.includes(needle)) return;
      total++;
      if (matches.length < maxResults) {
        matches.push({
          cell: `${columnLetter(c)}${firstRow + r}`,
          row: firstRow + r,
          value: text.length > 200 ? text.slice(0, 200) + "…" : text,
        });
      }
    });
  });
  return { matches, total };
}

module.exports = {
  DEFAULT_MAX_ROWS,
  MAX_OUTPUT_CHARS,
  valueOr,
  a1,
  columnLetter,
  columnIndex,
  getSheetIdByName,
  resolveTabTitle,
  resolveSheetId,
  formatTable,
  hexToRgb,
  buildCellFormat,
  findMatches,
};
