// src/pages/ReportDetail.jsx
// ======================================================================
// Report Detail Page (Okta SAML + Session-Based Auth)
// ----------------------------------------------------------------------
// ✔ No MSAL
// ✔ No frontend token handling
// ✔ Uses apiFetch() with session cookies
// ✔ No hardcoded backend URLs
// ✔ Displays multi-period report metadata
// ✔ Displays Supplier Name and BP Code
// ✔ Overall and current-page Purchase/CAF totals
// ✔ Sticky/frozen table header
// ✔ Show/hide detail columns with localStorage persistence
// ✔ Read-only database fields cannot be edited
// ✔ All previous functionality preserved
// ======================================================================

import React, { useCallback, useEffect, useMemo, useState } from "react";

import { useNavigate, useParams } from "react-router-dom";

import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle,
  ChevronDown,
  Columns3,
  FileText,
  Download,
  Link,
  Loader,
  Save,
  User,
} from "lucide-react";

import { apiFetch } from "../api/apiClient";
import { apiUrl } from "../api/config";

// Presentation only. Preserve the API's original matching and audit values.
const matchLabels = new Map([
  ["ship-to zip", "Ship-to ZIP"],
  ["ship-to city/state", "Ship-to City/State"],
  ["member zip", "Member ZIP"],
  ["member city/state", "Member City/State"],
  ["customer id / ship-to zip", "Customer ID and Ship-to ZIP"],
]);

function withMatchLabel(row) {
  const field = Object.hasOwn(row, "Match_Method")
    ? "Match_Method"
    : "match_method";
  const raw = row[field];
  if (typeof raw !== "string") return row;
  const method = raw.replace(/^\s*Task\s*(?:9|10)\s*:\s*/i, "");
  if (method === raw) return row;
  const key = method.trim().toLowerCase();
  const status = String(row.Match_Status ?? row.match_status ?? "")
    .trim()
    .toUpperCase();
  let label = method.trim();
  if (key === "no location") label = "Missing location information";
  else if (key === "manual selection") label = "Manual selection";
  else if (key === "selection cleared") label = "Selection cleared";
  else if (matchLabels.has(key)) {
    const check = matchLabels.get(key);
    if (status === "AUTO_MATCH") label = "Validated by " + check;
    else if (status === "REVIEW_REQUIRED" || status === "NO_MATCH")
      label = check + " needs review";
    else label = check;
  }
  return { ...row, [field]: label };
}

const READ_ONLY_FIELDS = new Set([
  "match_method",
  "cur_detail_id",
  "cur_header_id",
  "cur_id",
  "id",
  "report_number",

  // ================================================================
  // CLIENT REQUIREMENT
  // Member Number must be read-only on View Report.
  // Users should use Selected Member Number for member matching.
  // ================================================================
  "member_number",

  "approved_by",
  "approved_at_utc",
  "created_at_utc",
  "updated_at_utc",

  // Auto-populated from Selected Member Number.
  "matched_member_name",
  "purchase_dollars_src",
]);

const COLUMN_STORAGE_PREFIX = "reportDetailVisibleColumns";

const getColumnStorageKey = (reportNumber) =>
  `${COLUMN_STORAGE_PREFIX}:${reportNumber}`;

export default function ReportDetail() {
  const { reportNumber } = useParams();
  const navigate = useNavigate();

  // -------------------------------------------------------------------
  // STATE
  // -------------------------------------------------------------------
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState(null);
  const [rows, setRows] = useState([]);

  const [statusFilter, setStatusFilter] = useState("");
  const [dqFilter, setDqFilter] = useState("");
  const [search, setSearch] = useState("");

  const [editing, setEditing] = useState(null);
  const [bulkCaf, setBulkCaf] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [readinessBusy, setReadinessBusy] = useState(false);

  // Matched Member lookup
  const [memberLookupItems, setMemberLookupItems] = useState([]);
  const [memberLookupLoading, setMemberLookupLoading] = useState(false);
  const [memberLookupError, setMemberLookupError] = useState("");
  const [showMemberLookup, setShowMemberLookup] = useState(false);

  // Sorting and pagination
  const [sortField, setSortField] = useState(null);
  const [sortDir, setSortDir] = useState("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Column visibility
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState({});

  // ======================================================================
  // HELPERS
  // ======================================================================

  const getRowId = (row) =>
    row.Cur_Detail_ID ||
    row.Cur_Header_ID ||
    row.cur_id ||
    row.cur_detail_id ||
    row.id;

  const getRowStatus = (row) =>
    String(row?.DQ_Status || row?.dq_status || "")
      .trim()
      .toLowerCase();

  const getReportTypeDisplay = (report) => {
    const fileName = String(report?.filename || report?.file_name || "")
      .trim()
      .toUpperCase();

    if (fileName.startsWith("ZERO_SALES")) {
      return "Zero Sales";
    }

    const reportType = String(report?.report_type || "").trim();

    if (reportType.toLowerCase() === "members") {
      return "Report";
    }

    return reportType || "-";
  };

  const getPeriods = (report) => {
    if (Array.isArray(report?.periods) && report.periods.length > 0) {
      return report.periods
        .map((value) => String(value || "").trim())
        .filter(Boolean);
    }

    if (report?.period) {
      return String(report.period)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
    }

    return [];
  };

  const formatDate = (value) => {
    if (!value) return "-";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "-";
    }

    return date.toLocaleString();
  };

  const formatMoney = (value) =>
    Number(value || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const formatFieldLabel = (fieldName) => {
    const normalized = String(fieldName || "").toLowerCase();

    if (normalized === "matched_member_number") {
      return "Selected Member Number";
    }

    if (normalized === "matched_member_name") {
      return "Matched Member Name";
    }

    if (normalized === "caf") {
      return "CAF %";
    }

    if (normalized === "caf_dollars") {
      return "CAF Dollars";
    }

    if (normalized === "purchase_dollars_calc") {
      return "Purchase Dollars";
    }

    return String(fieldName)
      .replace(/_/g, " ")
      .replace(/\b\w/g, (character) => character.toUpperCase());
  };

  const getStatusStyle = (statusValue) => {
    const status = String(statusValue || "")
      .trim()
      .toLowerCase();

    if (status === "ready_for_approval") return "bg-indigo-100 text-indigo-700";
    if (status === "approved") {
      return "bg-green-100 text-green-700";
    }

    if (status === "failed") {
      return "bg-amber-100 text-amber-700";
    }

    if (status === "passed") {
      return "bg-blue-100 text-blue-700";
    }

    if (status === "validated") {
      return "bg-purple-100 text-purple-700";
    }

    if (
      ["new", "staged", "submitted", "pending", "processing"].includes(status)
    ) {
      return "bg-amber-100 text-amber-700";
    }

    return "bg-gray-100 text-gray-700";
  };

  const getStatusDisplay = (statusValue) => {
    const status = String(statusValue || "Pending")
      .trim()
      .toLowerCase();

    if (status === "ready_for_approval") return "Ready for Approval";
    if (status === "failed") return "Needs Review";
    return status.charAt(0).toUpperCase() + status.slice(1);
  };

  const getNumericField = (row, fieldNames) => {
    for (const fieldName of fieldNames) {
      const value = row?.[fieldName];

      if (value !== undefined && value !== null && value !== "") {
        const numberValue = Number(value);

        if (Number.isFinite(numberValue)) {
          return numberValue;
        }
      }
    }

    return 0;
  };

  const getPurchaseValue = (row) =>
    getNumericField(row, [
      "Purchase_Dollars_Calc",
      "purchase_dollars_calc",
      "Purchase_Dollars",
      "purchase_dollars",
    ]);

  const getCafValue = (row) =>
    getNumericField(row, ["CAF_Dollars", "caf_dollars"]);

  const isFinancialField = (field) =>
    [
      "purchase_dollars",
      "purchase_dollars_calc",
      "caf",
      "caf_dollars",
    ].includes(String(field).toLowerCase());

  const isReadOnlyField = (fieldName) =>
    String(fieldName).toLowerCase() === "auditor_passed_utc" ||
    READ_ONLY_FIELDS.has(String(fieldName || "").toLowerCase());

  const formatCellValue = (column, value) => {
    if (value === null || value === undefined) {
      return "";
    }

    const normalizedColumn = String(column || "").toLowerCase();
    if (
      normalizedColumn === "dq_status" &&
      String(value).trim().toLowerCase() === "failed"
    )
      return "Needs Review";

    if (
      ["purchase_dollars_calc", "purchase_dollars", "caf_dollars"].includes(
        normalizedColumn,
      )
    ) {
      const numericValue = Number(value);

      return Number.isFinite(numericValue)
        ? `$${formatMoney(numericValue)}`
        : String(value);
    }

    if (normalizedColumn === "caf" && Number.isFinite(Number(value))) {
      return `${Number((Number(value) * 100).toPrecision(12))}%`;
    }

    if (typeof value === "object") {
      return JSON.stringify(value);
    }

    return String(value);
  };

  // ======================================================================
  // FETCH REPORT SUMMARY AND ROWS
  // ======================================================================
  const fetchData = useCallback(async () => {
    setLoading(true);

    try {
      let summaryData = await apiFetch(
        apiUrl(`/reports/${reportNumber}/summary`),
      );
      // Task #10: automatically validate on report load, before reading rows.
      const report = summaryData?.report;
      const status = String(report?.report_status || report?.status || "")
        .trim()
        .toLowerCase();
      if (
        report &&
        !report.is_ready_for_approval &&
        !["approved", "ready_for_approval", "submitted"].includes(status) &&
        !/^ZERO_SALES/i.test(String(report.filename || "")) &&
        !/^zero[ _-]*sales$/i.test(String(report.report_type || ""))
      ) {
        try {
          const validation = await apiFetch(
            apiUrl(`/reports/${reportNumber}/validate-member-mapping`),
            {
              method: "PUT",
              body: JSON.stringify({ apply: true, automatic: true }),
            },
          );
          if (validation?.applied && validation.total > 0) {
            summaryData = await apiFetch(
              apiUrl(`/reports/${reportNumber}/summary`),
            );
          }
        } catch (validationError) {
          // Read-only users may receive 403. Existing report access remains available.
          console.warn(
            "Automatic member validation did not run:",
            validationError,
          );
        }
      }

      const queryParams = new URLSearchParams();

      if (statusFilter) {
        queryParams.set("status", statusFilter);
      }

      if (dqFilter) {
        queryParams.set("dq", dqFilter);
      }

      const queryString = queryParams.toString();

      const rowsData = await apiFetch(
        apiUrl(
          `/reports/${reportNumber}/rows${
            queryString ? `?${queryString}` : ""
          }`,
        ),
      );

      setSummary(summaryData);
      setRows(
        Array.isArray(rowsData?.rows) ? rowsData.rows.map(withMatchLabel) : [],
      );
    } catch (err) {
      console.error("❌ Error loading report:", err);

      setSummary(null);
      setRows([]);

      alert("❌ Failed to load report data.");
    } finally {
      setLoading(false);
    }
  }, [reportNumber, statusFilter, dqFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // ======================================================================
  // COLUMNS
  // ======================================================================
  const columns = useMemo(() => {
    const discoveredColumns = [];
    const seenColumns = new Set();

    rows.forEach((row) => {
      Object.keys(row || {}).forEach((column) => {
        if (!seenColumns.has(column)) {
          seenColumns.add(column);
          discoveredColumns.push(column);
        }
      });
    });

    const findColumn = (expectedName) =>
      discoveredColumns.find(
        (column) => String(column).toLowerCase() === expectedName.toLowerCase(),
      );

    const memberNumberColumn = findColumn("member_number");
    const memberNameColumn = findColumn("member_name");
    const matchedNumberColumn = findColumn("matched_member_number");
    const matchedNameColumn = findColumn("matched_member_name");

    const memberColumns = [
      memberNumberColumn,
      memberNameColumn,
      matchedNumberColumn,
      matchedNameColumn,
    ].filter(Boolean);

    const remainingColumns = discoveredColumns.filter(
      (column) => !memberColumns.includes(column),
    );

    const memberAddressIndex = remainingColumns.findIndex(
      (column) => String(column).toLowerCase() === "member_address",
    );

    if (memberAddressIndex >= 0) {
      remainingColumns.splice(memberAddressIndex, 0, ...memberColumns);
      return remainingColumns;
    }

    return [...memberColumns, ...remainingColumns];
  }, [rows]);

  useEffect(() => {
    if (columns.length === 0) {
      setVisibleColumns({});
      return;
    }

    const defaults = columns.reduce((result, column) => {
      result[column] = true;
      return result;
    }, {});

    try {
      const saved = window.localStorage.getItem(
        getColumnStorageKey(reportNumber),
      );

      if (!saved) {
        setVisibleColumns(defaults);
        return;
      }

      const parsed = JSON.parse(saved);

      setVisibleColumns({
        ...defaults,
        ...(parsed && typeof parsed === "object" ? parsed : {}),
      });
    } catch (error) {
      console.warn("Unable to load Report Detail column settings:", error);
      setVisibleColumns(defaults);
    }
  }, [columns, reportNumber]);

  useEffect(() => {
    if (columns.length === 0) {
      return;
    }

    try {
      window.localStorage.setItem(
        getColumnStorageKey(reportNumber),
        JSON.stringify(visibleColumns),
      );
    } catch (error) {
      console.warn("Unable to save Report Detail column settings:", error);
    }
  }, [visibleColumns, columns.length, reportNumber]);

  const displayedColumns = useMemo(
    () => columns.filter((column) => visibleColumns[column] !== false),
    [columns, visibleColumns],
  );

  const toggleColumn = (column) => {
    setVisibleColumns((previous) => ({
      ...previous,
      [column]: previous[column] === false,
    }));
  };

  const showAllColumns = () => {
    setVisibleColumns(
      columns.reduce((result, column) => {
        result[column] = true;
        return result;
      }, {}),
    );
  };

  const resetColumns = () => {
    try {
      window.localStorage.removeItem(getColumnStorageKey(reportNumber));
    } catch (error) {
      console.warn("Unable to reset Report Detail column settings:", error);
    }

    showAllColumns();
  };

  // ======================================================================
  // EDIT LOGIC
  // ======================================================================
  const startEdit = (row, field) => {
    if (
      isReadOnlyField(field) ||
      ((isFinancialField(field) ||
        String(field).toLowerCase() === "matched_member_number") &&
        getRowStatus(row) === "approved")
    ) {
      return;
    }

    const id = getRowId(row);

    if (!id) return;

    setEditing({
      cur_id: id,
      field,
      value:
        String(field).toLowerCase() === "caf" &&
        row[field] != null &&
        row[field] !== ""
          ? String(Number((Number(row[field]) * 100).toPrecision(12)))
          : (row[field] ?? ""),
    });

    setMemberLookupItems([]);
    setMemberLookupError("");
    setShowMemberLookup(
      String(field || "").toLowerCase() === "matched_member_number",
    );
  };

  const handleChange = (event) => {
    const value = event.target.value;
    setMemberLookupItems([]);
    setMemberLookupError("");
    setEditing((previous) => ({
      ...previous,
      value,
      selectedMemberId: null,
      selectedMember: null,
    }));
  };

  const cancelEdit = () => {
    setEditing(null);
    setMemberLookupItems([]);
    setMemberLookupError("");
    setShowMemberLookup(false);
  };

  useEffect(() => {
    const isMatchedMemberEdit =
      String(editing?.field || "").toLowerCase() === "matched_member_number";

    if (!isMatchedMemberEdit) {
      setMemberLookupItems([]);
      setMemberLookupError("");
      setMemberLookupLoading(false);
      setShowMemberLookup(false);
      return undefined;
    }

    if (editing?.selectedMemberId) {
      setMemberLookupLoading(false);
      setShowMemberLookup(false);
      return undefined;
    }

    const searchValue = String(editing?.value || "").trim();

    if (searchValue.length < 1) {
      setMemberLookupItems([]);
      setMemberLookupError("");
      setMemberLookupLoading(false);
      setShowMemberLookup(true);
      return undefined;
    }

    let cancelled = false;

    const timer = window.setTimeout(async () => {
      setMemberLookupLoading(true);
      setMemberLookupError("");
      setShowMemberLookup(true);

      try {
        const data = await apiFetch(
          apiUrl(`/reports/member-lookup?q=${encodeURIComponent(searchValue)}`),
        );

        if (cancelled) {
          return;
        }

        const items = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.members)
            ? data.members
            : Array.isArray(data?.rows)
              ? data.rows
              : [];

        setMemberLookupItems(items);
      } catch (error) {
        if (cancelled) {
          return;
        }

        console.error("❌ Member lookup failed:", error);
        setMemberLookupItems([]);
        setMemberLookupError(error?.message || "Unable to search members.");
      } finally {
        if (!cancelled) {
          setMemberLookupLoading(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    editing?.field,
    editing?.value,
    editing?.selectedMemberId,
    editing?.cur_id,
  ]);

  const selectMatchedMember = (member) => {
    const selectedMemberNumber = String(
      member?.member_number ??
        member?.Member_Number ??
        member?.memberNumber ??
        "",
    ).trim();

    const selectedMemberId = String(
      member?.member_id ?? member?.Member_ID ?? member?.memberId ?? "",
    ).trim();
    if (!selectedMemberNumber || !selectedMemberId) {
      setMemberLookupError("Member record is missing its Member ID.");
      return;
    }

    setEditing((previous) => ({
      ...previous,
      value: selectedMemberNumber,
      selectedMemberId,
      selectedMember: member,
    }));

    setMemberLookupItems([]);
    setMemberLookupError("");
    setShowMemberLookup(false);
  };

  const saveEdit = async () => {
    if (!editing || isReadOnlyField(editing.field)) return;

    let value = editing.value;
    const isMemberSelection =
      String(editing.field).toLowerCase() === "matched_member_number";
    if (isMemberSelection) {
      value = String(value ?? "").trim();
      if (value && !editing.selectedMemberId) {
        alert("Select a specific member record from the lookup before saving.");
        return;
      }
    }
    if (isFinancialField(editing.field)) {
      const raw = String(value ?? "").trim();
      value = raw === "" ? null : Number(raw);
      if (value !== null && !Number.isFinite(value)) {
        alert("Please enter a valid numeric value.");
        return;
      }
      if (value !== null && String(editing.field).toLowerCase() === "caf")
        value /= 100;
    }
    try {
      await apiFetch(apiUrl(`/reports/${reportNumber}/row/${editing.cur_id}`), {
        method: "PUT",
        body: JSON.stringify({
          field_name: editing.field,
          new_value: value,
          ...(isMemberSelection
            ? { selected_member_id: value ? editing.selectedMemberId : null }
            : {}),
          reason: "Manual correction",
        }),
      });

      setEditing(null);
      setMemberLookupItems([]);
      setMemberLookupError("");
      setShowMemberLookup(false);

      await fetchData();

      alert("✅ Row updated successfully");
    } catch (err) {
      console.error("❌ Save failed:", err);

      alert(`❌ ${err?.message || "Failed to save changes."}`);
    }
  };

  // ======================================================================
  // APPROVAL
  // ======================================================================
  const updateReadiness = async (ready) => {
    if (readinessBusy || bulkBusy || csvBusy || editing) return;
    if (
      !window.confirm(
        ready
          ? "I have validated the report header. Mark Ready for Approval?"
          : "Return this report to review?",
      )
    )
      return;
    setReadinessBusy(true);
    try {
      await apiFetch(apiUrl(`/reports/${reportNumber}/readiness`), {
        method: "PUT",
        body: JSON.stringify({ ready, headerValidated: ready }),
      });
      await fetchData();
    } catch (error) {
      alert(error?.message || "Unable to update report readiness.");
    } finally {
      setReadinessBusy(false);
    }
  };

  const applyBulkCaf = async () => {
    const percent = Number(bulkCaf);
    if (bulkBusy || editing) return;
    if (
      !bulkCaf.trim() ||
      !/^\d+(\.\d{1,2})?$/.test(bulkCaf.trim()) ||
      percent < 0 ||
      percent > 100
    ) {
      alert(
        "Enter a CAF percentage from 0 to 100 with up to two decimal places.",
      );
      return;
    }
    if (
      !window.confirm(
        `Apply ${percent}% CAF to all eligible unapproved rows in report #${reportNumber}, including rows outside current filters? Existing CAF amounts will be recalculated.`,
      )
    )
      return;
    setBulkBusy(true);
    try {
      const result = await apiFetch(
        apiUrl(`/reports/${reportNumber}/bulk-caf`),
        {
          method: "PUT",
          body: JSON.stringify({ caf_percent: percent }),
        },
      );
      setBulkCaf("");
      await fetchData();
      alert(`Bulk CAF update saved. ${result.updated_count} rows changed.`);
    } catch (err) {
      alert(err?.message || "Bulk CAF update failed.");
    } finally {
      setBulkBusy(false);
    }
  };

  const filterAndSortRows = (sourceRows) => {
    let list = [...sourceRows];

    const searchValue = search.trim().toLowerCase();

    if (searchValue) {
      list = list.filter((row) =>
        Object.entries(row).some(
          ([field, value]) =>
            (field.toLowerCase() === "dq_status" &&
              String(value ?? "")
                .trim()
                .toLowerCase() === "failed" &&
              "needs review".includes(searchValue)) ||
            String(value ?? "")
              .toLowerCase()
              .includes(searchValue),
        ),
      );
    }

    if (sortField) {
      list.sort((leftRow, rightRow) => {
        const leftValue = leftRow[sortField] ?? "";
        const rightValue = rightRow[sortField] ?? "";

        const leftNumber = Number(leftValue);
        const rightNumber = Number(rightValue);

        const bothNumeric =
          leftValue !== "" &&
          rightValue !== "" &&
          Number.isFinite(leftNumber) &&
          Number.isFinite(rightNumber);

        if (bothNumeric) {
          return sortDir === "asc"
            ? leftNumber - rightNumber
            : rightNumber - leftNumber;
        }

        return sortDir === "asc"
          ? String(leftValue).localeCompare(String(rightValue))
          : String(rightValue).localeCompare(String(leftValue));
      });
    }

    return list;
  };

  // Task #16: fetch fresh rows matching active filters, without pagination.
  const downloadReportCsv = async () => {
    if (csvBusy || bulkBusy || editing) return;
    setCsvBusy(true);
    try {
      const queryParams = new URLSearchParams();
      if (statusFilter) queryParams.set("status", statusFilter);
      if (dqFilter) queryParams.set("dq", dqFilter);
      const queryString = queryParams.toString();
      const data = await apiFetch(
        apiUrl(
          `/reports/${reportNumber}/rows${queryString ? `?${queryString}` : ""}`,
        ),
      );
      const exportRows = filterAndSortRows(
        Array.isArray(data?.rows) ? data.rows.map(withMatchLabel) : [],
      );
      if (!exportRows.length) {
        alert("No invoice records match the current filters.");
        return;
      }
      const fields = [
        ...new Set(exportRows.flatMap((row) => Object.keys(row))),
      ];
      const escapeCsv = (value) => {
        let text =
          value == null
            ? ""
            : typeof value === "object"
              ? JSON.stringify(value)
              : String(value);
        // Prevent spreadsheet formula execution; preserve signed numeric values.
        if (
          typeof value === "string" &&
          (/^[\t\r\n]/.test(text) || /^[\s\uFEFF]*[=+\-@]/.test(text)) &&
          !/^[+-]?\d+(?:\.\d+)?$/.test(text)
        )
          text = "'" + text;
        return '"' + text.replace(/"/g, '""') + '"';
      };
      const lines = [fields.map(escapeCsv).join(",")];
      for (const row of exportRows) {
        lines.push(
          fields
            .map((field) =>
              escapeCsv(
                field.toLowerCase() === "dq_status" &&
                  String(row[field] ?? "")
                    .trim()
                    .toLowerCase() === "failed"
                  ? "Needs Review"
                  : row[field],
              ),
            )
            .join(","),
        );
      }
      const blob = new Blob(["\uFEFF", lines.join("\r\n"), "\r\n"], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      try {
        link.href = url;
        link.download = `SSP_Report_${reportNumber}.csv`;
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) {
      console.error("CSV export failed:", err);
      alert(err?.message || "Failed to download report CSV.");
    } finally {
      setCsvBusy(false);
    }
  };

  const approveReport = async () => {
    if (readinessBusy || bulkBusy || editing) return;
    if (
      !window.confirm(
        "Approve this entire report, including rows outside the current filters?",
      )
    ) {
      return;
    }

    setReadinessBusy(true);
    try {
      await apiFetch(apiUrl(`/reports/${reportNumber}/approve`), {
        body: JSON.stringify({ readyAt: report.ready_for_approval_at_utc }),
        method: "PUT",
      });

      await fetchData();
      alert("✅ Report approved");
    } catch (err) {
      console.error("❌ Approve failed:", err);
      alert(`❌ ${err?.message || "Failed to approve report."}`);
    } finally {
      setReadinessBusy(false);
    }
  };

  const markPassed = async () => {
    if (readinessBusy || bulkBusy || csvBusy || editing) return;
    if (
      !window.confirm(
        `Confirm review of all ${totalRows} rows, including hidden pages and filtered rows. Override ${counts.failed_count} validation failures and mark unapproved rows as Passed?`,
      )
    )
      return;
    setReadinessBusy(true);
    try {
      await apiFetch(apiUrl(`/reports/${reportNumber}/mark-passed`), {
        method: "PUT",
        body: JSON.stringify({ confirmed: true, total: totalRows }),
      });
      if (statusFilter || dqFilter) {
        setStatusFilter("");
        setDqFilter("");
      } else await fetchData();
      setPage(1);
    } catch (error) {
      alert(error?.message || "Unable to mark rows as Passed.");
    } finally {
      setReadinessBusy(false);
    }
  };

  // ======================================================================
  // SEARCH, SORTING AND PAGINATION
  // ======================================================================
  const processed = useMemo(() => {
    const list = filterAndSortRows(rows);

    const total = list.length;
    const startIndex = (page - 1) * pageSize;
    const slice = list.slice(startIndex, startIndex + pageSize);

    return {
      total,
      filteredRows: list,
      slice,
    };
  }, [rows, search, sortField, sortDir, page, pageSize]);

  const totalPages = Math.max(1, Math.ceil(processed.total / pageSize));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const toggleSort = (field) => {
    setPage(1);

    if (sortField === field) {
      setSortDir((previous) => (previous === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  };

  // ======================================================================
  // TOTALS
  // ======================================================================
  const currentPageTotals = useMemo(
    () =>
      processed.slice.reduce(
        (totals, row) => {
          totals.purchase += getPurchaseValue(row);
          totals.caf += getCafValue(row);
          return totals;
        },
        { purchase: 0, caf: 0 },
      ),
    [processed.slice],
  );

  // ======================================================================
  // LOADING AND ERROR STATES
  // ======================================================================
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader className="animate-spin h-8 w-8 text-emerald-600" />
      </div>
    );
  }

  if (!summary?.report) {
    return (
      <div className="p-6">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="mb-4 flex items-center gap-2 text-slate-600 hover:text-slate-800"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>

        <div className="text-red-500">❌ Report not found</div>
      </div>
    );
  }

  const report = summary.report;
  const counts = summary.counts || {};
  const periods = getPeriods(report);

  const isZeroSales = getReportTypeDisplay(report) === "Zero Sales";
  const reportStatus = String(report.report_status || "")
    .trim()
    .toLowerCase();
  const isReady =
    report.is_ready_for_approval === true || report.is_ready_for_approval === 1;
  const totalRows = Number(counts.total_rows || 0);
  const approvedRows = Number(counts.approved_count || 0);
  const allRowsApproved = totalRows > 0 && totalRows === approvedRows;
  const eligibleRows =
    approvedRows +
    Number(counts.passed_count || 0) +
    Number(counts.validated_count || 0);
  const canMarkReady =
    totalRows > approvedRows &&
    eligibleRows === totalRows &&
    Number(counts.reviewed_count) === totalRows - approvedRows &&
    Number(counts.failed_count || 0) === 0;
  const showReadiness =
    !isZeroSales && reportStatus !== "approved" && totalRows > 0;

  // ======================================================================
  // MAIN UI
  // ======================================================================
  return (
    <div className="p-6 space-y-6">
      {/* PAGE HEADER */}
      <div className="space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="flex items-center gap-2 text-slate-600 hover:text-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>

          <h1 className="text-2xl font-bold flex flex-wrap items-center justify-center gap-3">
            Report #{report.report_number}
            <span
              className={`px-3 py-1 rounded-full text-sm font-semibold ${getStatusStyle(
                report.report_status,
              )}`}
            >
              {getStatusDisplay(report.report_status)}
            </span>
          </h1>

          <div className="flex flex-wrap gap-3">
            {showReadiness && !isReady && !allRowsApproved && (
              <button
                type="button"
                onClick={markPassed}
                disabled={
                  readinessBusy ||
                  bulkBusy ||
                  csvBusy ||
                  !!editing ||
                  canMarkReady
                }
                className="bg-blue-700 text-white px-4 py-2 rounded-lg disabled:opacity-50"
              >
                Mark All as Passed
              </button>
            )}
            {showReadiness && (
              <button
                type="button"
                onClick={() => updateReadiness(!isReady)}
                disabled={
                  readinessBusy ||
                  bulkBusy ||
                  csvBusy ||
                  !!editing ||
                  (!isReady && !canMarkReady)
                }
                title={
                  !isReady && !canMarkReady
                    ? "Review all rows and select Mark All as Passed first"
                    : "Admin / Accounting only"
                }
                className="bg-indigo-600 text-white px-4 py-2 rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {readinessBusy
                  ? "Updating..."
                  : isReady
                    ? "Return to Review"
                    : "Mark Ready for Approval"}
              </button>
            )}
            <button
              type="button"
              onClick={downloadReportCsv}
              disabled={csvBusy || bulkBusy || !!editing || isZeroSales}
              title="Download all saved invoice rows matching current filters, across all pages"
              className="flex items-center gap-2 bg-emerald-600 text-white px-4 py-2 rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Download className="h-4 w-4" />
              {csvBusy ? "Downloading..." : "Download CSV"}
            </button>
            <button
              type="button"
              onClick={approveReport}
              disabled={
                !isReady ||
                !canMarkReady ||
                isZeroSales ||
                readinessBusy ||
                bulkBusy ||
                !!editing ||
                reportStatus === "approved"
              }
              className="px-4 py-2 rounded-lg text-white font-semibold bg-emerald-600 disabled:opacity-50"
              title="Final approval requires a reviewed report marked Ready for Approval"
            >
              {allRowsApproved ? "Approved" : "Approve Report"}
            </button>

            <button
              type="button"
              onClick={() => navigate(`/reports/${reportNumber}/audit-log`)}
              className="bg-indigo-600 text-white px-4 py-2 rounded-lg hover:bg-indigo-700"
            >
              Audit Trail
            </button>
          </div>
        </div>

        {/* REPORT METADATA */}
        <div className="bg-white shadow rounded-lg p-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <MetadataItem
              icon={<FileText className="h-5 w-5 text-slate-500" />}
              label="Report Type"
              value={getReportTypeDisplay(report)}
            />

            <MetadataItem
              icon={<CalendarDays className="h-5 w-5 text-slate-500" />}
              label="Period(s)"
              value={periods.length > 0 ? periods.join(", ") : "-"}
            />

            <MetadataItem
              label="Supplier"
              value={
                report.supplier_name
                  ? `${report.supplier_name}${
                      report.bp_code ? ` (${report.bp_code})` : ""
                    }`
                  : report.bp_code || "-"
              }
            />

            <MetadataItem label="Contract" value={report.contract_id || "-"} />

            <MetadataItem
              icon={<Link className="h-5 w-5 text-slate-500" />}
              label="Linked Report Number"
              value={report.related_report_number || "-"}
            />

            <MetadataItem
              icon={<User className="h-5 w-5 text-slate-500" />}
              label="Uploaded By"
              value={
                report.uploaded_by_display ||
                report.uploaded_by_name ||
                report.uploaded_by ||
                "System"
              }
            />

            <MetadataItem
              label="Uploaded Date"
              value={formatDate(report.uploaded_at_utc)}
            />

            <MetadataItem label="File Name" value={report.filename || "-"} />
            {isReady && (
              <MetadataItem
                label="Ready for Approval By"
                value={report.ready_for_approval_by || "-"}
              />
            )}
            {isReady && (
              <MetadataItem
                label="Ready for Approval At"
                value={formatDate(report.ready_for_approval_at_utc)}
              />
            )}
          </div>
        </div>
      </div>

      {/* SUMMARY COUNTERS */}
      <div className="bg-white shadow rounded-lg p-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex items-center gap-2">
          <FileText className="text-slate-600" />
          <span>Total: {counts.total_rows ?? 0}</span>
        </div>

        <div className="flex items-center gap-2">
          <CheckCircle className="text-emerald-600" />
          <span>Passed: {counts.passed_count ?? 0}</span>
        </div>

        <div className="flex items-center gap-2">
          <AlertTriangle className="text-amber-700" />
          <span>Needs Review: {counts.failed_count ?? 0}</span>
        </div>

        <div className="flex items-center gap-2">
          <AlertTriangle className="text-purple-600" />
          <span>Validated: {counts.validated_count ?? 0}</span>
        </div>

        <div className="flex items-center gap-2">
          <CheckCircle className="text-blue-600" />
          <span>Approved: {counts.approved_count ?? 0}</span>
        </div>
      </div>

      {/* FINANCIAL TOTALS */}
      {/* CURRENT PAGE TOTALS */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <TotalCard
          label="Records on Current Page"
          value={processed.slice.length}
        />

        <TotalCard
          label="Current Page Purchase Total"
          value={`$${formatMoney(currentPageTotals.purchase)}`}
        />

        <TotalCard
          label="Current Page CAF Total"
          value={`$${formatMoney(currentPageTotals.caf)}`}
        />
      </div>

      {!isZeroSales &&
        String(report.report_status || "").toLowerCase() !== "approved" &&
        !allRowsApproved && (
          <div className="bg-white shadow rounded-lg p-4 space-y-2">
            <h2 className="font-semibold text-slate-800">
              Bulk CAF Percentage Update
            </h2>
            <p className="text-sm text-slate-600">
              Admin / Accounting only. Applies to all eligible unapproved report
              rows, including rows outside current filters.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                CAF %
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={bulkCaf}
                  onChange={(e) => setBulkCaf(e.target.value)}
                  disabled={bulkBusy}
                  placeholder="2.00"
                  className="block border rounded p-2 w-32"
                />
              </label>
              <button
                type="button"
                onClick={applyBulkCaf}
                disabled={bulkBusy || !!editing || !bulkCaf.trim()}
                className="bg-emerald-600 text-white rounded px-4 py-2 disabled:opacity-50"
              >
                {bulkBusy ? "Updating..." : "Apply Bulk CAF %"}
              </button>
            </div>
          </div>
        )}

      {/* FILTER BAR */}
      <div className="bg-white shadow p-4 rounded-lg">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center">
          <input
            type="text"
            placeholder="Search report rows..."
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            className="border p-2 rounded w-full xl:w-1/3"
          />

          <select
            className="border rounded px-3 py-2"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value="passed">Passed</option>
            <option value="failed">Needs Review</option>
            <option value="approved">Approved</option>
            <option value="validated">Validated</option>
          </select>

          <select
            className="border rounded px-3 py-2"
            value={dqFilter}
            onChange={(event) => {
              setDqFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All DQ</option>
            <option value="ok">DQ OK</option>
            <option value="warning">DQ Warning</option>
            <option value="error">DQ Error</option>
          </select>

          <button
            type="button"
            onClick={fetchData}
            className="px-4 py-2 bg-slate-200 rounded hover:bg-slate-300"
          >
            Apply
          </button>

          <button
            type="button"
            onClick={() => {
              setSearch("");
              setStatusFilter("");
              setDqFilter("");
              setPage(1);
            }}
            className="px-4 py-2 border border-slate-300 rounded hover:bg-slate-100"
          >
            Clear
          </button>

          <div className="relative xl:ml-auto">
            <button
              type="button"
              onClick={() => setShowColumnMenu((previous) => !previous)}
              className="inline-flex items-center gap-2 rounded border border-slate-300 px-4 py-2 hover:bg-slate-100"
            >
              <Columns3 className="h-4 w-4" />
              Show / Hide Columns
              <ChevronDown className="h-4 w-4" />
            </button>

            {showColumnMenu && (
              <div className="absolute right-0 z-50 mt-2 w-80 rounded border border-slate-200 bg-white p-4 shadow-xl">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">
                    Visible Columns
                  </span>

                  <button
                    type="button"
                    onClick={showAllColumns}
                    className="text-sm text-indigo-600 hover:underline"
                  >
                    Show All
                  </button>
                </div>

                <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                  {columns.map((column) => (
                    <label
                      key={column}
                      className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={visibleColumns[column] !== false}
                        onChange={() => toggleColumn(column)}
                      />

                      <span>{formatFieldLabel(column)}</span>
                    </label>
                  ))}
                </div>

                <div className="mt-4 flex justify-between border-t pt-3">
                  <button
                    type="button"
                    onClick={resetColumns}
                    className="text-sm text-slate-600 hover:underline"
                  >
                    Reset
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowColumnMenu(false)}
                    className="rounded bg-slate-800 px-3 py-1.5 text-sm text-white hover:bg-slate-900"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* DETAIL TABLE */}
      <div className="max-h-[65vh] overflow-auto bg-white shadow rounded-lg">
        <table className="min-w-full border text-sm">
          <thead className="sticky top-0 z-20 bg-slate-100 text-left shadow-sm">
            <tr>
              {displayedColumns.map((column) => (
                <th
                  key={column}
                  onClick={() => toggleSort(column)}
                  className="px-3 py-2 border cursor-pointer select-none whitespace-nowrap"
                >
                  <span className="inline-flex items-center gap-1">
                    {formatFieldLabel(column)}

                    {isReadOnlyField(column) && (
                      <span
                        className="text-[10px] font-normal text-slate-400"
                        title="Read-only field"
                      >
                        Read-only
                      </span>
                    )}

                    {sortField === column && (
                      <span className="text-xs">
                        {sortDir === "asc" ? "▲" : "▼"}
                      </span>
                    )}
                  </span>
                </th>
              ))}

              <th className="px-3 py-2 border whitespace-nowrap">
                Auditor Review
              </th>
            </tr>
          </thead>

          <tbody>
            {processed.slice.map((row, index) => {
              const dqStatus = getRowStatus(row);
              const rowId = getRowId(row);

              return (
                <tr
                  key={rowId || `row-${index}`}
                  className={`hover:bg-slate-50 ${
                    dqStatus === "approved"
                      ? "bg-green-50 border-l-4 border-green-400"
                      : dqStatus === "failed"
                        ? "bg-amber-50 border-l-4 border-amber-400"
                        : dqStatus === "passed"
                          ? "bg-blue-50 border-l-4 border-blue-400"
                          : dqStatus === "validated"
                            ? "bg-purple-50 border-l-4 border-purple-400"
                            : ""
                  }`}
                >
                  {displayedColumns.map((column) => {
                    const readOnly =
                      dqStatus === "approved" ||
                      isReadOnlyField(column) ||
                      ((isFinancialField(column) ||
                        String(column).toLowerCase() ===
                          "matched_member_number") &&
                        dqStatus === "approved");

                    const isEditing =
                      !readOnly &&
                      editing?.cur_id === rowId &&
                      editing?.field === column;

                    return (
                      <td
                        key={`${rowId}-${column}`}
                        className="px-3 py-2 border align-top"
                      >
                        {isEditing ? (
                          <div className="relative flex min-w-[360px] gap-2">
                            <div className="relative min-w-0 flex-1">
                              <input
                                value={editing.value}
                                inputMode={
                                  isFinancialField(column)
                                    ? "decimal"
                                    : undefined
                                }
                                onChange={handleChange}
                                onFocus={() => {
                                  if (
                                    String(column).toLowerCase() ===
                                    "matched_member_number"
                                  ) {
                                    if (!editing.selectedMemberId)
                                      setShowMemberLookup(true);
                                  }
                                }}
                                className="w-full min-w-48 rounded border px-2 py-1"
                                autoFocus
                                autoComplete="off"
                                placeholder={
                                  String(column).toLowerCase() ===
                                  "matched_member_number"
                                    ? "Search member number or name"
                                    : `Enter ${formatFieldLabel(column)}`
                                }
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    if (
                                      String(column).toLowerCase() !==
                                        "matched_member_number" ||
                                      memberLookupItems.length === 0
                                    ) {
                                      saveEdit();
                                    }
                                  }

                                  if (event.key === "Escape") {
                                    cancelEdit();
                                  }
                                }}
                              />

                              {editing.selectedMemberId &&
                                String(column).toLowerCase() ===
                                  "matched_member_number" && (
                                  <div className="mt-1 text-xs text-emerald-700">
                                    Selected:{" "}
                                    {editing.selectedMember?.member_name ||
                                      editing.value}{" "}
                                    (ID: {editing.selectedMemberId})
                                  </div>
                                )}
                              {String(column).toLowerCase() ===
                                "matched_member_number" &&
                                showMemberLookup && (
                                  <div className="absolute left-0 right-0 z-[100] mt-1 max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-xl">
                                    {memberLookupLoading && (
                                      <div className="px-3 py-2 text-sm text-slate-500">
                                        Searching members...
                                      </div>
                                    )}

                                    {!memberLookupLoading &&
                                      memberLookupError && (
                                        <div className="px-3 py-2 text-sm text-red-600">
                                          {memberLookupError}
                                        </div>
                                      )}

                                    {!memberLookupLoading &&
                                      !memberLookupError &&
                                      memberLookupItems.map(
                                        (member, memberIndex) => {
                                          const memberNumber = String(
                                            member?.member_number ??
                                              member?.Member_Number ??
                                              member?.memberNumber ??
                                              "",
                                          ).trim();

                                          const memberName = String(
                                            member?.member_name ??
                                              member?.Member_Name ??
                                              member?.memberName ??
                                              "",
                                          ).trim();

                                          const memberStatus = String(
                                            member?.status ??
                                              member?.Status ??
                                              "",
                                          ).trim();

                                          const memberId = String(
                                            member?.member_id ??
                                              member?.Member_ID ??
                                              member?.memberId ??
                                              "",
                                          ).trim();
                                          const address = [
                                            member.member_address,
                                            member.member_city,
                                            member.member_state,
                                            member.member_zip,
                                          ]
                                            .filter(Boolean)
                                            .join(", ");
                                          return (
                                            <button
                                              key={`${memberId}-${memberNumber}-${memberIndex}`}
                                              type="button"
                                              onMouseDown={(event) =>
                                                event.preventDefault()
                                              }
                                              onClick={() =>
                                                selectMatchedMember(member)
                                              }
                                              className="block w-full border-b border-slate-100 px-3 py-2 text-left text-sm last:border-b-0 hover:bg-emerald-50"
                                            >
                                              <div className="font-medium text-slate-800">
                                                {memberNumber || "-"}
                                                {memberName
                                                  ? ` — ${memberName}`
                                                  : ""}
                                              </div>

                                              <div className="mt-0.5 text-xs text-slate-600">
                                                Member ID: {memberId || "-"}
                                              </div>
                                              {address && (
                                                <div className="text-xs text-slate-500">
                                                  {address}
                                                </div>
                                              )}
                                              {memberStatus && (
                                                <div className="mt-0.5 text-xs text-slate-500">
                                                  Status: {memberStatus}
                                                </div>
                                              )}
                                            </button>
                                          );
                                        },
                                      )}

                                    {!memberLookupLoading &&
                                      !memberLookupError &&
                                      String(editing.value || "").trim() &&
                                      memberLookupItems.length === 0 && (
                                        <div className="px-3 py-2 text-sm text-slate-500">
                                          No matching members found.
                                        </div>
                                      )}

                                    {!memberLookupLoading &&
                                      !memberLookupError &&
                                      !String(editing.value || "").trim() && (
                                        <div className="px-3 py-2 text-sm text-slate-500">
                                          Enter a member number or member name.
                                        </div>
                                      )}
                                  </div>
                                )}
                            </div>

                            <button
                              type="button"
                              onClick={saveEdit}
                              disabled={
                                String(column).toLowerCase() ===
                                  "matched_member_number" &&
                                !!String(editing.value ?? "").trim() &&
                                !editing.selectedMemberId
                              }
                              className="rounded bg-emerald-600 px-2 text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Save"
                            >
                              <Save className="h-4 w-4" />
                            </button>

                            <button
                              type="button"
                              onClick={cancelEdit}
                              className="rounded border px-2 hover:bg-slate-100"
                              title="Cancel"
                            >
                              ×
                            </button>
                          </div>
                        ) : readOnly ? (
                          <span
                            className="block min-h-[32px] min-w-[140px] px-2 py-1 text-slate-600"
                            title="Read-only field"
                          >
                            {formatCellValue(column, row[column]) || (
                              <span className="text-slate-400">—</span>
                            )}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEdit(row, column)}
                            className="
                              block min-h-[32px] min-w-[140px] w-full
                              rounded px-2 py-1 text-left
                              hover:bg-slate-100
                              focus:outline-none focus:ring-2
                              focus:ring-emerald-300
                            "
                            title="Click to edit"
                          >
                            {formatCellValue(column, row[column]) || (
                              <span className="italic text-slate-400">
                                {String(column).toLowerCase() ===
                                "matched_member_number"
                                  ? "Select member number"
                                  : "Click to edit"}
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                    );
                  })}

                  <td className="px-3 py-2 border whitespace-nowrap">
                    {dqStatus === "approved"
                      ? "Approved"
                      : row.Auditor_Passed_UTC
                        ? "Passed"
                        : "Pending"}
                  </td>
                </tr>
              );
            })}

            {processed.slice.length === 0 && (
              <tr>
                <td
                  colSpan={Math.max(displayedColumns.length + 1, 1)}
                  className="text-center py-6 text-slate-500"
                >
                  {isZeroSales
                    ? "Zero Sales declaration has no detail rows."
                    : "No rows found"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* PAGINATION */}
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-gray-600">Rows per page:</span>

          <select
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
            className="border p-1 rounded"
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>

          <span className="text-sm text-gray-600 ml-3">
            {processed.total === 0
              ? "0–0 of 0"
              : `${(page - 1) * pageSize + 1}–${Math.min(
                  page * pageSize,
                  processed.total,
                )} of ${processed.total}`}
          </span>
        </div>

        <div className="flex gap-2 items-center">
          <button
            type="button"
            onClick={() => setPage((previous) => Math.max(1, previous - 1))}
            disabled={page === 1}
            className="px-3 py-1 border rounded disabled:opacity-50"
          >
            Prev
          </button>

          <span className="text-sm">
            Page {page} / {totalPages}
          </span>

          <button
            type="button"
            onClick={() =>
              setPage((previous) => Math.min(totalPages, previous + 1))
            }
            disabled={page >= totalPages}
            className="px-3 py-1 border rounded disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

/* ======================================================================
   METADATA ITEM
====================================================================== */
function MetadataItem({ icon = null, label, value }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2 text-sm text-slate-500">
        {icon}
        <span>{label}</span>
      </div>

      <div
        className="mt-1 font-medium text-slate-800 break-words"
        title={String(value ?? "-")}
      >
        {value ?? "-"}
      </div>
    </div>
  );
}

/* ======================================================================
   TOTAL CARD
====================================================================== */
function TotalCard({ label, value }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-sm text-slate-500">{label}</div>

      <div className="mt-1 text-xl font-semibold text-slate-900">{value}</div>
    </div>
  );
}
