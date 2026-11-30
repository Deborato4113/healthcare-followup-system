const Patient = require("../models/Patient");
const { HttpError, isString, handleError } = require("../utils/http");
const { parseCsv } = require("../utils/csvParse");
const { planImport } = require("../utils/importPatients");
const { audit } = require("../utils/audit");

const MAX_ROWS = 5000;
const MAX_LISTED_PROBLEMS = 300;

// POST /api/import/patients { csv: "<file text>", dryRun: true|false }
// dryRun (the default) only checks the file. With dryRun:false the valid rows are saved; rows with
// problems and duplicates are skipped and listed.
async function importPatients(req, res) {
  try {
    const { csv } = req.body || {};
    const dryRun = req.body?.dryRun !== false;
    if (!isString(csv) || !csv.trim()) throw new HttpError(400, "Please choose a CSV file");

    let rows;
    try {
      ({ rows } = parseCsv(csv, { maxRows: MAX_ROWS + 1 }));
    } catch (err) {
      throw new HttpError(400, err.message);
    }

    let plan;
    try {
      plan = await planImport(rows, req.clinic);
    } catch (err) {
      if (err.status) throw new HttpError(err.status, err.message);
      throw err;
    }

    const summary = {
      rows: rows.length - 1,
      ready: plan.ready.length,
      errors: plan.problems.filter((p) => p.kind === "error").length,
      duplicates: plan.problems.filter((p) => p.kind === "duplicate").length,
      columns: plan.columns,
      unknownColumns: plan.unknownColumns,
      problems: plan.problems.slice(0, MAX_LISTED_PROBLEMS),
      preview: plan.ready.slice(0, 5).map(({ row, data }) => ({ row, name: data.name, phone: data.phone, email: data.email })),
    };
    if (dryRun) return res.json({ dryRun: true, ...summary });

    let imported = 0;
    const late = [];
    if (plan.ready.length) {
      try {
        const docs = await Patient.insertMany(plan.ready.map((r) => r.data), { ordered: false });
        imported = docs.length;
      } catch (err) {
        // Someone added one of these patients while the import was running: keep the rest
        if (err.code !== 11000 && !err.writeErrors) throw err;
        imported = err.insertedDocs?.length ?? err.result?.insertedCount ?? 0;
        for (const we of err.writeErrors || []) {
          const r = plan.ready[we.index];
          if (r) late.push({ row: r.row, kind: "duplicate", message: "Added by someone else during the import" });
        }
      }
    }

    audit(req, "import", "patient", undefined, `Imported ${imported} patient(s) from a CSV file`);
    res.status(201).json({
      dryRun: false,
      ...summary,
      imported,
      problems: [...summary.problems, ...late].sort((a, b) => a.row - b.row),
    });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { importPatients, MAX_ROWS };
