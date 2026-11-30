"use client";

import { useState } from "react";
import Link from "next/link";
import PageHeader from "../../components/PageHeader";
import { api } from "../../lib/api";
import { useRequireRole } from "../../lib/auth";
import { ErrorNote } from "../../components/State";

const MAX_BYTES = 4.5 * 1024 * 1024;
const TEMPLATE = [
  "Name,Phone,Email,Date of birth,Gender,Blood group,Allergies,Medications,Notes,Language,Preferred channel,Opted out",
  "Asha Rao,9876543210,asha@example.com,31/01/1990,female,O+,Penicillin; Peanuts,Metformin 500mg,Type 2 follow-up,en,email,no",
  "Ravi Kumar,+91 98765 43211,ravi@example.com,1985-07-14,male,,,,,hi,whatsapp,no",
].join("\r\n");

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(["﻿" + TEMPLATE], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "patients-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

function Stat({ label, value, tone = "text-ink" }) {
  return (
    <div className="bg-card border border-line rounded-xl p-4">
      <p className="font-mono text-[11px] text-muted mb-1">{label}</p>
      <p className={`font-display text-[26px] leading-none ${tone}`}>{value}</p>
    </div>
  );
}

export default function ImportPatientsPage() {
  const { user, ready, allowed } = useRequireRole("admin");
  const [file, setFile] = useState(null);
  const [csv, setCsv] = useState("");
  const [check, setCheck] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!ready || !user || !allowed) return null;

  async function choose(e) {
    const f = e.target.files?.[0];
    setCheck(null);
    setResult(null);
    setError("");
    setCsv("");
    setFile(f || null);
    if (!f) return;
    if (f.size > MAX_BYTES) return setError("This file is too big (the limit is about 4 MB, or 5000 patients). Split it into smaller files.");
    const text = await f.text();
    setCsv(text);
    setBusy(true);
    try {
      setCheck(await api.importPatients(text, true));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    setBusy(true);
    setError("");
    try {
      setResult(await api.importPatients(csv, false));
      setCheck(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const shown = result || check;

  return (
    <div>
      <PageHeader
        eyebrow="PATIENTS"
        title="Import patients"
        description="Bring in patients from a spreadsheet (CSV). The file is checked first; nothing is saved until you confirm."
        action={<Link href="/patients" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Back to patients</Link>}
      />
      <div className="px-10 py-8 space-y-6 max-w-5xl">
        <section className="bg-card border border-line rounded-xl p-6 space-y-4">
          <div className="text-sm text-ink-soft space-y-1.5">
            <p>
              <span className="font-medium text-ink">Required columns:</span> Name, Phone, Email.{" "}
              <span className="font-medium text-ink">Optional:</span> Date of birth (31/01/1990), Gender, Blood group, Allergies and Medications
              (separated by ;), Notes, Language (en / hi), Preferred channel (email / whatsapp / sms), Opted out (yes / no).
            </p>
            <p>Phone numbers without a country code get your clinic&apos;s code. Patients whose phone number is already here are skipped, so importing the same file twice is safe.</p>
            <p>In Excel or Google Sheets: File → Save as / Download → CSV.</p>
            <p className="text-[13px] text-muted">
              Only import people who agreed to hear from the clinic. Anyone marked &ldquo;Opted out: yes&rdquo; gets no automated messages.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep cursor-pointer">
              {file ? "Choose another file" : "Choose CSV file"}
              <input type="file" accept=".csv,text/csv" onChange={choose} className="sr-only" />
            </label>
            <button type="button" onClick={downloadTemplate} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">
              Download template
            </button>
            {file && <span className="text-[13px] text-muted font-mono">{file.name}</span>}
          </div>
        </section>

        {busy && <p className="text-sm text-muted">{result || !check ? "Checking the file…" : "Importing…"}</p>}
        {error && <ErrorNote>{error}</ErrorNote>}

        {shown && (
          <>
            {result ? (
              <p role="status" className="text-sm text-teal-deep bg-sage-soft rounded-md px-4 py-3">
                Imported {result.imported} patient{result.imported === 1 ? "" : "s"}.{" "}
                {result.problems.length > 0 && `${result.problems.length} row${result.problems.length === 1 ? " was" : "s were"} skipped (listed below).`}{" "}
                <Link href="/patients" className="underline">See patients</Link>
              </p>
            ) : null}
            <div className="grid grid-cols-4 gap-4">
              <Stat label="ROWS IN FILE" value={shown.rows} />
              <Stat label={result ? "IMPORTED" : "READY TO IMPORT"} value={result ? result.imported : shown.ready} tone="text-teal-deep" />
              <Stat label="ALREADY HERE / REPEATED" value={shown.duplicates} tone="text-amber" />
              <Stat label="WITH PROBLEMS" value={shown.errors} tone="text-clay" />
            </div>

            {shown.unknownColumns?.length > 0 && (
              <p className="text-[13px] text-muted">Columns ignored: {shown.unknownColumns.join(", ")}</p>
            )}

            {check && check.ready > 0 && (
              <section className="bg-card border border-line rounded-xl p-6">
                <h2 className="font-display text-[18px] text-ink mb-3">First patients to be added</h2>
                <table className="w-full text-sm mb-5">
                  <thead className="text-left text-[12px] text-muted font-mono">
                    <tr><th className="py-1 font-normal">ROW</th><th className="py-1 font-normal">NAME</th><th className="py-1 font-normal">PHONE</th><th className="py-1 font-normal">EMAIL</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {check.preview.map((p) => (
                      <tr key={p.row}><td className="py-1.5 font-mono text-muted">{p.row}</td><td className="py-1.5">{p.name}</td><td className="py-1.5 font-mono">{p.phone}</td><td className="py-1.5">{p.email}</td></tr>
                    ))}
                  </tbody>
                </table>
                <button onClick={runImport} disabled={busy} className="bg-teal text-white text-sm font-medium rounded-md px-5 py-2.5 hover:bg-teal-deep disabled:opacity-60">
                  Import {check.ready} patient{check.ready === 1 ? "" : "s"}
                  {check.problems.length > 0 ? ` and skip ${check.problems.length} row${check.problems.length === 1 ? "" : "s"}` : ""}
                </button>
              </section>
            )}
            {check && check.ready === 0 && <p className="text-sm text-ink-soft">No rows can be imported. Fix the problems below and choose the file again.</p>}

            {shown.problems.length > 0 && (
              <section className="bg-card border border-line rounded-xl p-6">
                <h2 className="font-display text-[18px] text-ink mb-1">Rows that {result ? "were" : "will be"} skipped</h2>
                <p className="text-[12px] text-muted mb-3">Row numbers match the spreadsheet (the heading is row 1).</p>
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-line">
                    {shown.problems.map((p, i) => (
                      <tr key={`${p.row}-${i}`} className="align-top">
                        <td className="py-1.5 pr-3 font-mono text-muted w-16">Row {p.row}</td>
                        <td className={`py-1.5 pr-3 w-28 text-[12px] ${p.kind === "error" ? "text-clay" : "text-amber"}`}>{p.kind === "error" ? "Problem" : "Skipped"}</td>
                        <td className="py-1.5 text-ink-soft whitespace-normal">{p.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {shown.errors + shown.duplicates > shown.problems.length && (
                  <p className="text-[12px] text-muted mt-2">Showing the first {shown.problems.length}.</p>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
