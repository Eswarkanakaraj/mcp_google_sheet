"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../sheet_helpers");
const { fakeGoogle } = require("./fake_google");

test("columnLetter and columnIndex are inverses", () => {
  assert.equal(H.columnLetter(0), "A");
  assert.equal(H.columnLetter(25), "Z");
  assert.equal(H.columnLetter(26), "AA");
  assert.equal(H.columnLetter(701), "ZZ");
  for (const n of [0, 1, 25, 26, 27, 51, 52, 701, 702]) {
    assert.equal(H.columnIndex(H.columnLetter(n)), n);
  }
  assert.throws(() => H.columnIndex("A1"), /not a valid column/);
});

test("a1 quotes tab names and doubles single quotes", () => {
  assert.equal(H.a1("Sheet1", "A1:B2"), "'Sheet1'!A1:B2");
  assert.equal(H.a1("Bob's tab", "A1"), "'Bob''s tab'!A1");
  assert.equal(H.a1("Sheet1"), "'Sheet1'");
});

test("valueOr keeps 0 and replaces only missing values", () => {
  assert.equal(H.valueOr(0, 2), 0);
  assert.equal(H.valueOr(undefined, 2), 2);
  assert.equal(H.valueOr(null, 2), 2);
});

test("getSheetIdByName: exact, case-insensitive, trailing-space tolerant, and clear error", async () => {
  const { sheets } = fakeGoogle();
  assert.equal(await H.getSheetIdByName(sheets, "x", "TASK ANLAYSIS "), 42);
  assert.equal(await H.getSheetIdByName(sheets, "x", "task anlaysis "), 42);
  assert.equal(await H.getSheetIdByName(sheets, "x", "TASK ANLAYSIS"), 42); // forgot the trailing space
  await assert.rejects(() => H.getSheetIdByName(sheets, "x", "Nope"), /not found.*'Intro', 'TASK ANLAYSIS '/);
});

test("resolveSheetId: name, numeric id (including 0), or first tab", async () => {
  const { sheets } = fakeGoogle();
  assert.equal(await H.resolveSheetId(sheets, "x", { sheet: "Intro" }), 777);
  assert.equal(await H.resolveSheetId(sheets, "x", { sheetId: 5 }), 5);
  assert.equal(await H.resolveSheetId(sheets, "x", { sheetId: 0 }), 0);
  assert.equal(await H.resolveSheetId(sheets, "x", {}), 777);
});

test("hexToRgb accepts #RRGGBB, RRGGBB and #RGB, and rejects junk", () => {
  assert.deepEqual(H.hexToRgb("#FF0000"), { red: 1, green: 0, blue: 0 });
  assert.deepEqual(H.hexToRgb("00ff00"), { red: 0, green: 1, blue: 0 });
  assert.deepEqual(H.hexToRgb("#00F"), { red: 0, green: 0, blue: 1 });
  assert.throws(() => H.hexToRgb("red"), /not a valid colour/);
});

test("buildCellFormat writes only the options that were passed", () => {
  const f = H.buildCellFormat({ bold: true, backgroundColor: "#FFFFFF" });
  assert.equal(f.fields, "userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColor");
  assert.deepEqual(f.userEnteredFormat.textFormat, { bold: true });

  const off = H.buildCellFormat({ bold: false }); // false is a real choice, not "missing"
  assert.equal(off.fields, "userEnteredFormat.textFormat.bold");
  assert.equal(off.userEnteredFormat.textFormat.bold, false);

  assert.throws(() => H.buildCellFormat({}), /at least one style option/);
  assert.throws(() => H.buildCellFormat({ fontSize: -1 }), /positive/);
  assert.throws(() => H.buildCellFormat({ horizontalAlignment: "MIDDLE" }), /LEFT, CENTER or RIGHT/);
});

test("findMatches returns real sheet coordinates, honours column, case and limit", () => {
  const rows = [
    ["Module", "Task", "Status"],
    ["SP-07", "Downtime: add responsibility", "Pending"],
    ["SP-07", "Dispute: typo", "Completed"],
    ["SP-08", "downtime refund", "Pending"],
  ];
  const all = H.findMatches(rows, "downtime");
  assert.equal(all.total, 2);
  assert.deepEqual(all.matches.map((m) => m.cell), ["B2", "B4"]);

  // Case-sensitive: only the lowercase "downtime" in B4 matches, not "Downtime:" in B2.
  const sensitive = H.findMatches(rows, "downtime", { matchCase: true });
  assert.equal(sensitive.total, 1);
  assert.equal(sensitive.matches[0].cell, "B4");
  assert.equal(H.findMatches(rows, "DOWNTIME", { matchCase: true }).total, 0);
  assert.equal(H.findMatches(rows, "pending", { column: "C" }).total, 2);
  assert.equal(H.findMatches(rows, "pending", { column: "B" }).total, 0);

  const limited = H.findMatches(rows, "sp-0", { maxResults: 2 });
  assert.equal(limited.total, 3);
  assert.equal(limited.matches.length, 2);

  const shifted = H.findMatches(rows, "typo", { firstRow: 61 });
  assert.equal(shifted.matches[0].cell, "B63");
});

test("formatTable puts one row per line and stays valid JSON", () => {
  const out = H.formatTable({ range: "A1:B2", total_rows: 2 }, [["a", "b"], ["c", "d"]]);
  assert.equal(out.split("\n").length, 4);
  const parsed = JSON.parse(out);
  assert.deepEqual(parsed.values, [["a", "b"], ["c", "d"]]);
  assert.equal(parsed.total_rows, 2);
});
