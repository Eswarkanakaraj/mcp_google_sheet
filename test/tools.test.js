"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { TOOL_DEFINITIONS, executeTool } = require("../tools");
const { fakeGoogle } = require("./fake_google");

const textOf = (result) => result.content[0].text;
const parse = (result) => JSON.parse(textOf(result));

// ── Tool list & safety hints ───────────────────────────────────────────────
test("tool list: 19 unique tools, each with a schema and complete safety hints", () => {
  assert.equal(TOOL_DEFINITIONS.length, 19);
  const names = TOOL_DEFINITIONS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  for (const t of TOOL_DEFINITIONS) {
    assert.ok(t.description.length > 10, `${t.name} needs a description`);
    assert.equal(t.inputSchema.type, "object");
    for (const required of t.inputSchema.required || []) {
      assert.ok(t.inputSchema.properties[required], `${t.name}: required '${required}' is not a property`);
    }
    const a = t.annotations;
    assert.ok(a && a.title, `${t.name} needs annotations.title`);
    for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
      assert.equal(typeof a[k], "boolean", `${t.name}.${k} must be set`);
    }
    if (a.readOnlyHint) assert.equal(a.destructiveHint, false, `${t.name}: a read-only tool cannot be destructive`);
  }
});

test("safety hints: which tools read, which destroy, which reach outside", () => {
  const by = Object.fromEntries(TOOL_DEFINITIONS.map((t) => [t.name, t.annotations]));
  for (const name of ["list_spreadsheets", "list_sheets", "get_sheet_data", "find_in_sheet"]) {
    assert.equal(by[name].readOnlyHint, true, `${name} should be read-only`);
  }
  for (const name of ["update_cells", "batch_update_cells", "clear_range", "delete_sheet", "add_dropdown_validation", "copy_data_validation"]) {
    assert.equal(by[name].destructiveHint, true, `${name} should be flagged destructive`);
  }
  for (const name of ["append_rows", "create_sheet", "create_spreadsheet", "format_google_sheet"]) {
    assert.equal(by[name].destructiveHint, false, `${name} should not be flagged destructive`);
  }
  assert.equal(by.share_spreadsheet.openWorldHint, true);
  assert.equal(TOOL_DEFINITIONS.filter((t) => t.annotations.openWorldHint).length, 1);
});

test("unknown tool names are rejected, including inherited object keys", async () => {
  const { ctx } = fakeGoogle();
  await assert.rejects(() => executeTool("nope", {}, ctx), /not found/);
  await assert.rejects(() => executeTool("constructor", {}, ctx), /not found/);
  await assert.rejects(() => executeTool("toString", {}, ctx), /not found/);
});

// ── Reading ────────────────────────────────────────────────────────────────
test("get_sheet_data caps rows and says where the next chunk starts", async () => {
  const values = Array.from({ length: 300 }, (_, i) => [`r${i + 1}`, "x"]);
  const g = fakeGoogle({ values, valuesRange: "'Tasks'!A1:B300" });
  const d = parse(await executeTool("get_sheet_data", { sheet: "Tasks" }, g.ctx));
  assert.equal(d.total_rows, 300);
  assert.equal(d.returned_rows, 200);
  assert.equal(d.truncated, true);
  assert.match(d.note, /range 'A201:B400'/);
  assert.equal(d.values[199][0], "r200");

  const all = parse(await executeTool("get_sheet_data", { sheet: "Tasks", max_rows: 0 }, g.ctx));
  assert.equal(all.returned_rows, 300);
  assert.equal(all.truncated, false);
});

test("get_sheet_data also caps by size, and numbers the next chunk from the real start row", async () => {
  const values = Array.from({ length: 100 }, (_, i) => [`row${i}`, "y".repeat(1000)]);
  const g = fakeGoogle({ values, valuesRange: "'Wide'!A61:B160" });
  const res = await executeTool("get_sheet_data", { sheet: "Wide", range: "A61:B160" }, g.ctx);
  const d = JSON.parse(textOf(res));
  assert.ok(textOf(res).length < 45000, `output was ${textOf(res).length} chars`);
  assert.ok(d.returned_rows >= 30 && d.returned_rows < 100, `returned ${d.returned_rows}`);
  assert.equal(d.truncated, true);
  assert.match(d.note, new RegExp(`sheet row ${61 + d.returned_rows}`));
});

test("get_sheet_data always returns at least one row, even if that row is huge", async () => {
  const g = fakeGoogle({ values: [["z".repeat(50000)], ["small"]], valuesRange: "'T'!A1:A2" });
  const d = parse(await executeTool("get_sheet_data", { sheet: "T" }, g.ctx));
  assert.equal(d.returned_rows, 1);
});

test("get_sheet_data quotes tab names with apostrophes", async () => {
  const g = fakeGoogle({ values: [["a"]] });
  await executeTool("get_sheet_data", { sheet: "Bob's tab", range: "A1" }, g.ctx);
  assert.equal(g.only("values.get")[0].arg.range, "'Bob''s tab'!A1");
});

test("a tab name typed without its trailing space or in another case still reaches the right tab", async () => {
  const g = fakeGoogle({ values: [["a"]] });
  await executeTool("get_sheet_data", { sheet: "task anlaysis", range: "A1" }, g.ctx);
  assert.equal(g.only("values.get")[0].arg.range, "'TASK ANLAYSIS '!A1", "must use the tab's exact title");
  await executeTool("append_rows", { sheet: "TASK ANLAYSIS", data: [["x"]] }, g.ctx);
  assert.equal(g.only("values.append")[0].arg.range, "'TASK ANLAYSIS '!A1");
  await assert.rejects(
    () => executeTool("get_sheet_data", { sheet: "No such tab" }, g.ctx),
    /not found.*Tabs: 'Intro', 'TASK ANLAYSIS '/
  );
});

test("find_in_sheet returns matches with positions", async () => {
  const g = fakeGoogle({ values: [["Task", "Status"], ["Fix dispute", "Done"], ["Fix downtime", "Pending"]] });
  const d = parse(await executeTool("find_in_sheet", { sheet: "Tasks", query: "FIX" }, g.ctx));
  assert.equal(d.total_matches, 2);
  assert.deepEqual(d.matches.map((m) => m.cell), ["A2", "A3"]);
  await assert.rejects(() => executeTool("find_in_sheet", { sheet: "Tasks" }, g.ctx), /'query' is required/);
});

// ── Writing ────────────────────────────────────────────────────────────────
test("append_rows appends after the last row without overwriting", async () => {
  const g = fakeGoogle();
  const d = parse(await executeTool("append_rows", { sheet: "Tasks", data: [["a", "b"], ["c", "d"]] }, g.ctx));
  const call = g.only("values.append")[0].arg;
  assert.equal(call.range, "'Tasks'!A1");
  assert.equal(call.insertDataOption, "INSERT_ROWS");
  assert.equal(call.valueInputOption, "USER_ENTERED");
  assert.deepEqual(call.resource.values, [["a", "b"], ["c", "d"]]);
  assert.equal(call.spreadsheetId, "DEFAULT");
  assert.equal(d.updatedRows, 2);
  await assert.rejects(() => executeTool("append_rows", { sheet: "Tasks", data: [] }, g.ctx), /at least one row/);
  await assert.rejects(() => executeTool("append_rows", { sheet: "Tasks", data: ["flat"] }, g.ctx), /2D array/);
});

test("update_cells and batch_update_cells validate input and use the given spreadsheet", async () => {
  const g = fakeGoogle();
  await executeTool("update_cells", { spreadsheet_id: "OTHER", sheet: "T", range: "A1:B1", data: [["x", "y"]] }, g.ctx);
  assert.equal(g.only("values.update")[0].arg.spreadsheetId, "OTHER");
  await assert.rejects(() => executeTool("update_cells", { sheet: "T", range: "A1", data: "nope" }, g.ctx), /2D array/);

  await executeTool("batch_update_cells", { sheet: "T", ranges: { "A1:B1": [[1, 2]], "D1": [[3]] } }, g.ctx);
  const sent = g.only("values.batchUpdate")[0].arg.resource.data;
  assert.deepEqual(sent.map((d) => d.range), ["'T'!A1:B1", "'T'!D1"]);
  await assert.rejects(() => executeTool("batch_update_cells", { sheet: "T", ranges: [] }, g.ctx), /mapping A1 ranges/);
});

test("clear_range needs an explicit range and quotes the tab name", async () => {
  const g = fakeGoogle();
  await assert.rejects(() => executeTool("clear_range", { sheet: "Tasks" }, g.ctx), /'range' is required/);
  assert.equal(g.only("values.clear").length, 0, "nothing must be cleared when the range is missing");
  const res = await executeTool("clear_range", { sheet: "Bob's", range: "A2:B3" }, g.ctx);
  assert.equal(g.only("values.clear")[0].arg.range, "'Bob''s'!A2:B3");
  assert.match(textOf(res), /Cleared/);
});

// ── Tabs ───────────────────────────────────────────────────────────────────
test("delete_sheet refuses unless confirm_name matches, and sends nothing when refused", async () => {
  const g = fakeGoogle();
  await assert.rejects(
    () => executeTool("delete_sheet", { sheet: "Intro", confirm_name: "intro" }, g.ctx),
    /confirm_name .* must be exactly the same/
  );
  await assert.rejects(() => executeTool("delete_sheet", { sheet: "Intro" }, g.ctx), /'confirm_name' is required/);
  assert.equal(g.only("spreadsheets.batchUpdate").length, 0, "no delete must be sent when refused");

  await executeTool("delete_sheet", { sheet: "Intro", confirm_name: "Intro" }, g.ctx);
  assert.deepEqual(g.only("spreadsheets.batchUpdate")[0].arg.resource.requests, [{ deleteSheet: { sheetId: 777 } }]);
});

test("rename_sheet and freeze_panes build the right requests", async () => {
  const g = fakeGoogle();
  await executeTool("rename_sheet", { sheet: "Intro", new_title: "Overview" }, g.ctx);
  assert.deepEqual(g.only("spreadsheets.batchUpdate")[0].arg.resource.requests, [
    { updateSheetProperties: { properties: { sheetId: 777, title: "Overview" }, fields: "title" } },
  ]);

  await executeTool("freeze_panes", { sheet: "TASK ANLAYSIS ", rows: 1 }, g.ctx);
  assert.deepEqual(g.only("spreadsheets.batchUpdate")[1].arg.resource.requests, [
    { updateSheetProperties: { properties: { sheetId: 42, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
  ]);

  await executeTool("freeze_panes", { rows: 0, columns: 2 }, g.ctx); // 0 = unfreeze, and no tab given -> first tab
  const last = g.only("spreadsheets.batchUpdate")[2].arg.resource.requests[0].updateSheetProperties;
  assert.equal(last.properties.sheetId, 777);
  assert.deepEqual(last.properties.gridProperties, { frozenRowCount: 0, frozenColumnCount: 2 });

  await assert.rejects(() => executeTool("freeze_panes", { sheet: "Intro" }, g.ctx), /'rows' and\/or 'columns'/);
});

// ── Formatting & validation (the four fixed bugs) ──────────────────────────
test("format_google_sheet uses the given spreadsheet_id and tab NAME, and a precise field mask", async () => {
  const g = fakeGoogle();
  await executeTool("format_google_sheet", {
    spreadsheet_id: "OTHER", sheet: "TASK ANLAYSIS ", bold: true, backgroundColor: "#FF0000", startRowIndex: 0, endRowIndex: 1,
  }, g.ctx);
  const call = g.only("spreadsheets.batchUpdate")[0].arg;
  assert.equal(call.spreadsheetId, "OTHER", "must not fall back to the default spreadsheet");
  const rc = call.resource.requests[0].repeatCell;
  assert.equal(rc.range.sheetId, 42);
  assert.equal(rc.range.startRowIndex, 0, "0 must be kept");
  assert.equal(rc.range.endRowIndex, 1);
  assert.equal(rc.fields, "userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColor");
  assert.deepEqual(rc.cell.userEnteredFormat.backgroundColor, { red: 1, green: 0, blue: 0 });
  await assert.rejects(() => executeTool("format_google_sheet", { sheet: "Intro" }, g.ctx), /at least one style option/);
});

test("add_dropdown_validation: spreadsheet_id honoured, tab by name, row 0 kept, defaults only when missing", async () => {
  const g = fakeGoogle();
  await executeTool("add_dropdown_validation", {
    spreadsheet_id: "OTHER", sheet: "Intro", columnIndex: 3, options: ["A", "B"], startRowIndex: 0,
  }, g.ctx);
  let call = g.only("spreadsheets.batchUpdate")[0].arg;
  assert.equal(call.spreadsheetId, "OTHER");
  let range = call.resource.requests[0].setDataValidation.range;
  assert.equal(range.sheetId, 777);
  assert.equal(range.startRowIndex, 0, "a start row of 0 must not become 2");
  assert.equal(range.startColumnIndex, 3);
  assert.equal(range.endColumnIndex, 4);

  await executeTool("add_dropdown_validation", { columnIndex: 0, options: ["A"] }, g.ctx);
  call = g.only("spreadsheets.batchUpdate")[1].arg;
  range = call.resource.requests[0].setDataValidation.range;
  assert.equal(call.spreadsheetId, "DEFAULT");
  assert.equal(range.startRowIndex, 2, "default start row when not given");
  assert.equal(range.endRowIndex, 1000);
  assert.equal(range.startColumnIndex, 0, "column 0 is a real column");

  await assert.rejects(() => executeTool("add_dropdown_validation", { options: ["A"] }, g.ctx), /columnIndex is required/);
  await assert.rejects(() => executeTool("add_dropdown_validation", { columnIndex: 1, options: [] }, g.ctx), /non-empty array/);
});

test("copy_data_validation resolves the tab by name", async () => {
  const g = fakeGoogle();
  await executeTool("copy_data_validation", {
    sheet: "TASK ANLAYSIS ", startRowIndex: 2, endRowIndex: 3, startColumnIndex: 3, endColumnIndex: 4,
    dstStartRowIndex: 3, dstEndRowIndex: 100, dstStartColumnIndex: 3, dstEndColumnIndex: 4,
  }, g.ctx);
  const cp = g.only("spreadsheets.batchUpdate")[0].arg.resource.requests[0].copyPaste;
  assert.equal(cp.source.sheetId, 42);
  assert.equal(cp.destination.sheetId, 42);
  assert.equal(cp.pasteType, "PASTE_DATA_VALIDATION");
  await assert.rejects(() => executeTool("copy_data_validation", { sheet: "Intro" }, g.ctx), /is required/);
});

// ── Drive tools ────────────────────────────────────────────────────────────
test("share_spreadsheet reports partial failures instead of failing everything", async () => {
  const g = fakeGoogle({ shareFailsFor: ["bad@example.com"] });
  const d = parse(await executeTool("share_spreadsheet", {
    recipients: [{ email_address: "ok@example.com", role: "reader" }, { email_address: "bad@example.com", role: "writer" }],
    send_notification: false,
  }, g.ctx));
  assert.deepEqual(d.success, [{ email: "ok@example.com", role: "reader" }]);
  assert.equal(d.failed[0].email, "bad@example.com");
  assert.equal(g.only("permissions.create")[0].arg.sendNotificationEmail, false);
});

test("list_spreadsheets filters by folder and create_spreadsheet moves into a folder", async () => {
  const g = fakeGoogle();
  const list = parse(await executeTool("list_spreadsheets", { folder_id: "F1" }, g.ctx));
  assert.deepEqual(list, [{ id: "S1", title: "Plan" }]);
  assert.match(g.only("files.list")[0].arg.q, /'F1' in parents/);

  const created = parse(await executeTool("create_spreadsheet", { title: "Q4", folder_id: "F1" }, g.ctx));
  assert.equal(created.url, "https://docs.google.com/spreadsheets/d/NEW_ID/edit");
  assert.equal(g.only("files.update")[0].arg.addParents, "F1");
  await assert.rejects(() => executeTool("create_spreadsheet", {}, g.ctx), /'title' is required/);
});

test("set_column_widths sends one dimension update per column", async () => {
  const g = fakeGoogle();
  await executeTool("set_column_widths", { sheet: "Intro", startColumnIndex: 2, widths: [100, 300] }, g.ctx);
  const requests = g.only("spreadsheets.batchUpdate")[0].arg.resource.requests;
  assert.deepEqual(requests.map((r) => [r.updateDimensionProperties.range.startIndex, r.updateDimensionProperties.properties.pixelSize]), [[2, 100], [3, 300]]);
  assert.equal(requests[0].updateDimensionProperties.range.sheetId, 777);
  await assert.rejects(() => executeTool("set_column_widths", { widths: [0] }, g.ctx), /positive whole numbers/);
});

test("set_value_colors adds one rule per value and checks its input before sending", async () => {
  const g = fakeGoogle();
  const colors = [{ value: "Pass", backgroundColor: "#00FF00" }, { value: "Fail", backgroundColor: "#FF0000", textColor: "#FFF" }];
  await executeTool("set_value_colors", { sheet: "Intro", columnIndex: 5, startRowIndex: 3, endRowIndex: 70, colors }, g.ctx);
  const requests = g.only("spreadsheets.batchUpdate")[0].arg.resource.requests;
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].addConditionalFormatRule.rule.ranges[0], { sheetId: 777, startRowIndex: 3, endRowIndex: 70, startColumnIndex: 5, endColumnIndex: 6 });
  assert.equal(requests[1].addConditionalFormatRule.rule.booleanRule.condition.values[0].userEnteredValue, "Fail");
  await assert.rejects(() => executeTool("set_value_colors", { columnIndex: 5, colors: [{ value: "x", backgroundColor: "red" }] }, g.ctx), /not a valid colour/);
  assert.equal(g.only("spreadsheets.batchUpdate").length, 1);
});
