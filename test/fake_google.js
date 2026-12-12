"use strict";
// A fake Google client for tests. It records every call so tests can check exactly
// what would have been sent to Google, without any network or real spreadsheet.

function fakeGoogle({
  tabs = [
    { sheetId: 777, title: "Intro" },
    { sheetId: 42, title: "TASK ANLAYSIS " },
    { sheetId: 1, title: "Tasks" },
    { sheetId: 2, title: "T" },
    { sheetId: 3, title: "Wide" },
    { sheetId: 4, title: "Bob's tab" },
    { sheetId: 5, title: "Bob's" },
  ],
  values = [],
  valuesRange,
  shareFailsFor = [],
} = {}) {
  const calls = [];
  const record = (name, result) => async (arg) => {
    calls.push({ name, arg });
    return typeof result === "function" ? result(arg) : result;
  };

  const sheets = {
    spreadsheets: {
      get: record("spreadsheets.get", { data: { sheets: tabs.map((properties) => ({ properties })) } }),
      create: record("spreadsheets.create", { data: { spreadsheetId: "NEW_ID" } }),
      batchUpdate: record("spreadsheets.batchUpdate", {
        data: { replies: [{ addSheet: { properties: { sheetId: 9, title: "New" } } }] },
      }),
      values: {
        get: record("values.get", (a) => ({ data: { range: valuesRange || a.range, values } })),
        update: record("values.update", { data: { updatedCells: 1 } }),
        batchUpdate: record("values.batchUpdate", { data: { totalUpdatedCells: 1 } }),
        append: record("values.append", { data: { updates: { updatedRange: "'Tasks'!A5:B6", updatedRows: 2 } } }),
        clear: record("values.clear", (a) => ({ data: { clearedRange: a.range } })),
      },
    },
  };

  const drive = {
    files: {
      list: record("files.list", { data: { files: [{ id: "S1", name: "Plan" }] } }),
      update: record("files.update", { data: {} }),
    },
    permissions: {
      create: async (arg) => {
        calls.push({ name: "permissions.create", arg });
        if (shareFailsFor.includes(arg.resource.emailAddress)) throw new Error("not allowed");
        return { data: {} };
      },
    },
  };

  const only = (name) => calls.filter((c) => c.name === name);
  return { sheets, drive, calls, only, ctx: { sheets, drive, defaultSpreadsheetId: "DEFAULT" } };
}

module.exports = { fakeGoogle };
