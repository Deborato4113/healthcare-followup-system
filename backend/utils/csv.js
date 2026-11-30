// Builds CSV text for the exports. Cells that start with = + - @ are prefixed so a spreadsheet never runs
// them as a formula (CSV injection), e.g. when a patient is named "=HYPERLINK(...)".

function cell(value) {
  let s = value === undefined || value === null ? "" : String(value);
  // Plain numbers and phone numbers (+919876543210) are safe as they are; anything else starting with a formula character is not
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) && !/^\+\d{6,15}$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers, rows) {
  const lines = [headers.map(cell).join(",")];
  for (const row of rows) lines.push(row.map(cell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`; // BOM so Excel opens UTF-8 (Hindi names) correctly
}

module.exports = { toCsv, cell };
