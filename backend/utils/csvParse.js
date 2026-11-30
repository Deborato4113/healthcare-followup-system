// Reads CSV text (RFC 4180: quoted fields, "" inside quotes, CRLF or LF line ends).
// Handles the byte-order mark Excel adds, and files saved with ";" or tab as the separator
// (common in European Excel settings).
function detectDelimiter(firstLine) {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch] += 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ",";
}

function parseCsv(text, { maxRows = Infinity } = {}) {
  const src = String(text || "").replace(/^﻿/, "");
  const delimiter = detectDelimiter(src.split(/\r?\n/, 1)[0] || "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0].trim() === "")) rows.push(row); // skip blank lines
    row = [];
    if (rows.length > maxRows) throw new Error(`The file has more than ${maxRows - 1} rows`);
  };

  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += ch;
      }
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) endField();
    else if (ch === "\n") endRow();
    else if (ch === "\r") {
      if (src[i + 1] !== "\n") endRow();
    } else field += ch;
    i += 1;
  }
  if (quoted) throw new Error("The file has a quote (\") that is never closed");
  if (field !== "" || row.length) endRow();
  return { rows, delimiter };
}

module.exports = { parseCsv, detectDelimiter };
