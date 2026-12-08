// src/components/upload/FilePreviewCard.jsx
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Upload,
  CheckCircle,
  XCircle,
  Loader2,
} from "lucide-react";

export default function FilePreviewCard({
  item,
  onUpload,
  disabled,
  userGroups = [], // 🔑 from /api/me (kept for backward compatibility)
  // ✅ NEW (recommended): pass from UploadDashboard so UI matches requirements
  userType, // "bp" | "internal"
  canViewValidationDetails, // true for Admin/Accounting/SSP_Admins
}) {
  const { name, preview, validation, status, progress, error } = item;
  const [showAllErrors, setShowAllErrors] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const rowCount = preview?.rows?.length || 0;
  const pageCount = Math.max(1, Math.ceil(rowCount / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const money = (entry) =>
    entry?.valid
      ? new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD",
        }).format(entry.total)
      : "—";

  // ================================
  // 🔐 Internal user detection (Okta-based)
  // ================================
  const groups = Array.isArray(userGroups) ? userGroups : [];

  const isInternalByGroups =
    groups.includes("SSP_Admins") ||
    groups.includes("SSP_Test") ||
    groups.includes("Admin") ||
    groups.includes("Internal");

  const isInternalByType = String(userType || "").toLowerCase() === "internal";

  // Keep old behavior working AND support new role gating
  const isInternal = isInternalByType || isInternalByGroups;

  // ================================
  // ✅ Who can see validation errors / error card?
  // - Per requirement: Only Admin + Accounting should see details
  // - If parent passes canViewValidationDetails, use it
  // - Else fall back to: internal users can see (backward compatible)
  // ================================
  const canSeeErrors = useMemo(() => {
    if (typeof canViewValidationDetails === "boolean")
      return canViewValidationDetails;
    return isInternal; // fallback (so we don’t break existing screens)
  }, [canViewValidationDetails, isInternal]);

  return (
    <div className="min-w-0 border border-slate-200 rounded-2xl bg-white p-5 shadow-md">
      {/* ================================
          Filename + Status Badge
      ================================= */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-bold text-emerald-700">
            Invoice Data Preview
          </h3>
          <p className="mt-1 break-all text-sm text-slate-500">{name}</p>
        </div>

        {status === "ready" && (
          <span className="text-xs px-2 py-1 bg-slate-200 rounded">Ready</span>
        )}

        {status === "uploading" && (
          <span className="text-xs px-2 py-1 bg-blue-200 rounded flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" /> Uploading…
          </span>
        )}

        {status === "uploaded" && (
          <span className="text-xs px-2 py-1 bg-emerald-200 rounded flex items-center gap-1 text-emerald-800">
            <CheckCircle className="h-3 w-3" /> Uploaded
          </span>
        )}

        {/* ✅ Only show "Error" badge to Admin/Accounting (or internal fallback) */}
        {status === "error" && canSeeErrors && (
          <span className="text-xs px-2 py-1 bg-red-200 rounded flex items-center gap-1 text-red-800">
            <XCircle className="h-3 w-3" /> Error
          </span>
        )}
      </div>

      {/* ================================
          ✅ VALIDATION RESULTS
          - BP should NOT see error alerts/card/details
          - Admin/Accounting sees full error list
          - Everyone can still upload (button stays)
      ================================= */}
      {validation && (
        <div className="mt-2 text-sm">
          {/* ✅ Always show success message when ok */}
          {validation.ok ? (
            <p className="text-emerald-600">
              ✅ {validation.rowCount || 0} rows validated successfully
            </p>
          ) : (
            <>
              {/* ✅ If user is NOT allowed, hide the error section completely */}
              {canSeeErrors ? (
                <div className="text-red-600">
                  <p className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="h-4 w-4" />
                    {validation.errors?.length || 0} issue(s) found
                  </p>

                  <ul className="list-disc ml-6 text-xs mt-1 space-y-1">
                    {(showAllErrors
                      ? validation.errors
                      : (validation.errors || []).slice(0, 5)
                    ).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>

                  {validation.errors?.length > 5 && (
                    <button
                      onClick={() => setShowAllErrors(!showAllErrors)}
                      className="mt-2 text-xs text-indigo-600 underline"
                    >
                      {showAllErrors
                        ? "Show less"
                        : `Show more (${validation.errors.length - 5} more)`}
                    </button>
                  )}

                  <p className="text-xs text-slate-500 mt-2">
                    Note: The file can still be uploaded. Validation issues will
                    be emailed.
                  </p>
                </div>
              ) : null}
            </>
          )}
        </div>
      )}

      {/* ================================
          🔒 FILE PREVIEW (INTERNAL ONLY)
          - keep existing behavior
      ================================= */}
      {preview && isInternal && (
        <section className="mt-4 min-w-0">
          {preview.summary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs text-slate-600">Total Invoice Records</p>
                <p className="text-2xl text-emerald-700 font-semibold">
                  {preview.summary.rowCount.toLocaleString()}
                </p>
              </div>
              {[
                ["Total Purchase $", preview.summary.purchase],
                ["Total CAF $", preview.summary.caf],
              ].map(([label, entry]) => (
                <div
                  key={label}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <p className="text-xs text-slate-600">{label}</p>
                  <p className="text-2xl text-emerald-700 font-semibold break-words">
                    {money(entry)}
                  </p>
                  {(entry.missing > 0 || entry.invalid > 0) && (
                    <p className="text-xs text-amber-700">
                      Partial total: {entry.missing} missing, {entry.invalid}{" "}
                      invalid
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h4 className="font-semibold text-sm">
              Invoice Records ({preview.headers.length} columns)
            </h4>
            <label className="text-xs">
              Rows per page:{" "}
              <select
                className="border rounded p-1"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
              >
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="overflow-auto max-h-[560px] border rounded">
            <table className="w-full text-sm whitespace-nowrap">
              <thead className="sticky top-0 bg-slate-100">
                <tr>
                  {preview.headers.map((h, i) => (
                    <th key={i} className="border px-2 py-2 text-left">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(start, start + pageSize).map((row, r) => (
                  <tr key={start + r} className="even:bg-slate-50">
                    {row.map((cell, i) => (
                      <td key={i} className="border px-3 py-2">
                        {cell == null ? "" : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 mt-2 text-xs text-slate-600">
            <span>
              Showing {rowCount ? start + 1 : 0}–
              {Math.min(start + pageSize, rowCount)} of{" "}
              {rowCount.toLocaleString()} records
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="border rounded px-2 py-1 disabled:opacity-40"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </button>
              <span>
                Page {currentPage} of {pageCount}
              </span>
              <button
                type="button"
                className="border rounded px-2 py-1 disabled:opacity-40"
                disabled={currentPage >= pageCount}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Totals use all preview detail records, excluding blank and
            identified summary rows. Missing and invalid amounts are excluded
            from sums.
          </p>
        </section>
      )}

      {/* ================================
          Upload Progress + Error
      ================================= */}
      <div className="mt-4 border-t pt-4">
        {status === "uploading" && (
          <div className="w-full bg-slate-200 h-2 rounded mb-2">
            <div
              className="h-2 bg-blue-500 rounded"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}

        {/* ✅ ERROR MESSAGE (Admin/Accounting only; BP should not see it) */}
        {status === "error" && error && canSeeErrors && (
          <p className="text-xs text-red-600 mt-1">⚠ {error}</p>
        )}

        <button
          onClick={() => onUpload(item.id)}
          disabled={disabled}
          className="ml-auto flex items-center gap-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 px-4 py-2 font-semibold disabled:opacity-60"
        >
          <Upload className="h-4 w-4" /> Upload to Azure
        </button>
      </div>
    </div>
  );
}
