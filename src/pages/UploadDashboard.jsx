// src/pages/UploadDashboard.jsx
// ======================================================================
// Excel Upload Dashboard
// ----------------------------------------------------------------------
// ✔ Responsive layout
// ✔ Report Details displayed full width
// ✔ Prevents Recent Uploads table from collapsing left-side cards
// ✔ Multi-period selection
// ✔ Locked-period validation
// ✔ Supplier and Contract lookup
// ✔ Azure Blob upload
// ✔ Existing functionality preserved
// ======================================================================

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ContainerClient } from "@azure/storage-blob";
import * as XLSX from "xlsx";

import {
  CloudUpload,
  FileSpreadsheet,
  FileX,
  LockKeyhole,
  Plus,
  Upload,
  X,
} from "lucide-react";

import { useNavigate } from "react-router-dom";
import { useAccount } from "@azure/msal-react";

import FilePreviewCard from "../components/upload/FilePreviewCard";
import RecentUploadsCard from "../components/upload/RecentUploadsCard";

import { apiFetch } from "../api/apiClient";
import { apiUrl } from "../api/config";

/* ======================================================================
   TOAST HELPER
====================================================================== */

function useToast() {
  return {
    toast: ({ title, description, variant }) => {
      if (variant === "destructive") {
        alert(`${title}\n${description || ""}`);
      } else {
        console.log(`${title}${description ? ` - ${description}` : ""}`);
      }
    },
  };
}

/* ======================================================================
   CONSTANTS
====================================================================== */

const MAX_FILE_SIZE_MB = 50;
const ACCEPT = [".xlsx", ".xls", ".csv"];
const SAS_URL = import.meta.env.VITE_AZURE_BLOB_SAS_URL;

const REQUIRED_COLUMNS = [
  "customer_id",
  "member_number",
  "member_name",
  "purchase_dollars",
  "caf",
  "caf_dollars",
];

// Task #11: financial columns remain required, but their values may be blank.
const REQUIRED_ROW_FIELDS = ["customer_id", "member_number", "member_name"];

const MEMBER_ADDRESS_FIELDS = [
  "member_address",
  "member_city",
  "member_state",
  "member_zip",
];

const SHIP_TO_ADDRESS_FIELDS = [
  "ship_to",
  "ship_to_address",
  "ship_to_city",
  "ship_to_state",
  "ship_to_zip",
];

/* ======================================================================
   HELPERS
====================================================================== */

// Supplier mappings derived from the supplied client mapping workbooks.
const SSP_HEADERS = [
  "customer_id",
  "member_number",
  "member_name",
  "member_address",
  "member_city",
  "member_state",
  "member_zip",
  "po",
  "invoice",
  "invoice_date",
  "ship_to",
  "ship_to_address",
  "ship_to_city",
  "ship_to_state",
  "ship_to_zip",
  "item",
  "manufacturer",
  "manufacturer_part",
  "um",
  "desc",
  "unspsc",
  "category",
  "subcategory",
  "retail_price",
  "contract_price",
  "qty",
  "purchase_dollars",
  "caf",
  "caf_dollars",
];
const SUPPLIER_MAPPINGS = {
  bh: {
    member_name: "member_name",
    member_city: "member_city",
    member_state: "member_state",
    member_zip: "member_zip",
    ship_to: "ship_to",
    ship_to_city: "ship_to_city",
    ship_to_state: "ship_to_state",
    ship_to_zip: "ship_to_zip",
    invoice_date: "Invoice Date",
    invoice: "Invoice",
    po: "PO",
    item: "item",
    manufacturer: "manufacturer",
    manufacturer_part: "manufacturer_part",
    um: "um",
    desc: "desc_",
    unspsc: "unspsc",
    category: "category",
    subcategory: "subcategory",
    retail_price: "retail_price",
    contract_price: "contract_price",
    qty: "qty",
    purchase_dollars: "purchase_dollars",
    caf: "caf",
    caf_dollars: "caf_dollars",
    customer_id: "customer_id",
  },
  grainger: {
    customer_id: "Customer Acct#",
    member_number: "E&I Member ID",
    member_name: "Sold-to Member Name",
    member_address: "Sold-to Member Address",
    member_city: "Sold-to Member City",
    member_state: "Sold-to Member State",
    member_zip: "Sold-to Member Zip",
    po: "Member PO#",
    invoice: "Invoice#",
    invoice_date: "Invoice Date",
    ship_to: "Ship-to Name",
    ship_to_address: "Ship-to Address",
    ship_to_city: "Ship-to City",
    ship_to_state: "Ship-to State",
    ship_to_zip: "Ship-to Zip Code",
    item: "Item#",
    manufacturer: "Manufacturer",
    manufacturer_part: "Manufacturer Part#",
    um: "UM",
    desc: "Product Description",
    unspsc: "UNSPSC",
    category: "Category",
    subcategory: "Subcategory",
    retail_price: "Retail Price",
    contract_price: "Contract Price",
    qty: "Qty",
    purchase_dollars: "Purchase Amount",
    caf: "CAF %",
    caf_dollars: "CAF Amount",
  },
};
const headerKey = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase();

// Informatica expects invoice dates as MM/DD/YYYY text, not ISO dates.
function normalizeInvoiceDate(value, date1904 = false) {
  if (value == null || String(value).trim() === "") return "";
  let y, m, d;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    y = value.getFullYear();
    m = value.getMonth() + 1;
    d = value.getDate();
  } else if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value, { date1904 });
    if (parsed) ({ y, m, d } = parsed);
  } else {
    const text = String(value).trim();
    const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
    const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (iso) [, y, m, d] = iso.map(Number);
    else if (us) [, m, d, y] = us.map(Number);
  }
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    y < 1900 ||
    y > 9999 ||
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    throw new Error(`Invalid invoice date: ${String(value)}`);
  }
  return `${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}/${y}`;
}

function prepareWorksheet(workbook, sheetName, template, originalFile) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error("Select a valid worksheet.");
  if (template === "standard" && workbook.SheetNames.length === 1) {
    const json = XLSX.utils.sheet_to_json(sheet, { defval: "" });
    if (!json.length) throw new Error("No report detail rows found.");
    const headers = Object.keys(json[0]);
    return { file: originalFile, json, headers };
  }
  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: true,
    blankrows: false,
  });
  const mapping =
    template === "standard"
      ? Object.fromEntries(SSP_HEADERS.map((h) => [h, h]))
      : SUPPLIER_MAPPINGS[template];
  const expected = Object.values(mapping).map(headerKey);
  const headerIndex = matrix.findIndex(
    (row, i) => i < 30 && expected.every((h) => row.map(headerKey).includes(h)),
  );
  if (headerIndex < 0)
    throw new Error(
      "Worksheet does not match the selected template. Select the detail worksheet and correct template.",
    );
  const sourceHeaders = matrix[headerIndex].map(headerKey);
  if (expected.some((h) => sourceHeaders.filter((v) => v === h).length !== 1))
    throw new Error("Duplicate source column names.");
  const indices = SSP_HEADERS.map((h) =>
    mapping[h] ? sourceHeaders.indexOf(headerKey(mapping[h])) : -1,
  );
  const data = matrix
    .slice(headerIndex + 1)
    .filter((row) => row.some((v) => String(v ?? "").trim() !== ""))
    .map((row) =>
      indices.map((idx, i) => {
        let value = idx < 0 ? "" : (row[idx] ?? "");
        if (SSP_HEADERS[i] === "invoice_date" && template !== "standard")
          return normalizeInvoiceDate(
            value,
            Boolean(workbook.Workbook?.WBProps?.date1904),
          );
        if (SSP_HEADERS[i] === "invoice_date" && value instanceof Date)
          return value;
        if (
          SSP_HEADERS[i] === "caf" &&
          typeof value === "string" &&
          value.trim().endsWith("%")
        ) {
          const rate = Number(value.trim().slice(0, -1));
          if (Number.isFinite(rate)) return rate / 100;
        }
        return value;
      }),
    );
  if (!data.length) throw new Error("No report detail rows found.");
  // Keep the original standard single-sheet file; otherwise upload exactly the selected data.
  let file = originalFile;
  if (template !== "standard" || workbook.SheetNames.length > 1) {
    const output = XLSX.utils.book_new();
    const outputSheet = XLSX.utils.aoa_to_sheet([SSP_HEADERS, ...data], {
      cellDates: true,
      dateNF: "mm/dd/yyyy",
    });
    const dateColumn = SSP_HEADERS.indexOf("invoice_date");
    if (template !== "standard") {
      console.info("SSP SUPPLIER FIX VERSION 4", {
        template,
        sheetName,
        rows: data.length,
      });
      data.forEach((row, index) => {
        const address = XLSX.utils.encode_cell({ r: index + 1, c: dateColumn });
        const value = row[dateColumn];
        // Replace the entire cell to remove any inherited date metadata.
        outputSheet[address] = { t: "s", v: String(value ?? ""), z: "@" };
      });
    }
    if (template !== "standard") {
      const moneyFields = [
        "retail_price",
        "contract_price",
        "purchase_dollars",
        "caf_dollars",
      ];
      data.forEach((row, index) => {
        for (const field of [...moneyFields, "caf"]) {
          const c = SSP_HEADERS.indexOf(field);
          const cell = outputSheet[XLSX.utils.encode_cell({ r: index + 1, c })];
          if (cell?.t === "n")
            cell.z = field === "caf" ? "0.00%" : '"$"#,##0.00';
        }
      });
    }
    XLSX.utils.book_append_sheet(output, outputSheet, "VRF Desired Format");
    const bytes = XLSX.write(output, {
      bookType: "xlsx",
      type: "array",
      ...(template !== "standard" ? { bookSST: true } : {}),
    });
    if (template !== "standard") {
      // Verify the actual serialized workbook, not only the in-memory cells.
      const verified = XLSX.read(bytes, { type: "array", cellDates: false });
      const verifiedSheet = verified.Sheets["VRF Desired Format"];
      data.forEach((row, index) => {
        const address = XLSX.utils.encode_cell({ r: index + 1, c: dateColumn });
        const expected = String(row[dateColumn] ?? "");
        const cell = verifiedSheet[address];
        if (expected === "" && (!cell || cell.v === "")) return;
        if (
          !cell ||
          cell.t !== "s" ||
          cell.v !== expected ||
          !/^\d{2}\/\d{2}\/\d{4}$/.test(expected)
        ) {
          throw new Error(
            `Invoice date verification failed at ${address}. Upload stopped.`,
          );
        }
      });
      console.info("SSP SUPPLIER FIX VERSION 4: serialized Excel verified", {
        rows: data.length,
        sample: data.slice(0, 5).map((row, index) => {
          const address = XLSX.utils.encode_cell({
            r: index + 1,
            c: dateColumn,
          });
          const cell = verifiedSheet[address];
          return { address, value: cell?.v ?? "", type: cell?.t ?? "blank" };
        }),
      });
    }
    file = new File(
      [bytes],
      originalFile.name.replace(/\.[^.]+$/, "") + "_SSP.xlsx",
      {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    );
  }
  if (bytesToMB(file.size) > MAX_FILE_SIZE_MB)
    throw new Error("Converted file exceeds 50 MB.");
  const json = data.map((row) =>
    Object.fromEntries(SSP_HEADERS.map((h, i) => [h, row[i]])),
  );
  return { file, json, headers: SSP_HEADERS };
}

function bytesToMB(bytes) {
  return bytes / 1024 / 1024;
}

function sanitize(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function nowIsoCompact() {
  return new Date().toISOString().replace(/[:.]/g, "").slice(0, 15);
}

function buildBlobPath(file) {
  const currentDate = new Date();

  const year = currentDate.getFullYear();

  const month = String(currentDate.getMonth() + 1).padStart(2, "0");

  const day = String(currentDate.getDate()).padStart(2, "0");

  return `${year}/${month}/${day}/${nowIsoCompact()}_${sanitize(file.name)}`;
}

function normalizeBoolean(value) {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    String(value).toLowerCase() === "true"
  );
}

function normalizePeriodKey(value) {
  if (value == null || value === "") {
    return "";
  }

  const text = String(value).trim();

  if (/^\d{4}-\d{2}$/.test(text)) {
    return text;
  }

  const datePrefixMatch = text.match(/^(\d{4})-(\d{2})/);

  if (datePrefixMatch) {
    return `${datePrefixMatch[1]}-${datePrefixMatch[2]}`;
  }

  const parsedDate = new Date(`${text} 01`);

  if (!Number.isNaN(parsedDate.getTime())) {
    return `${parsedDate.getFullYear()}-${String(
      parsedDate.getMonth() + 1,
    ).padStart(2, "0")}`;
  }

  return text;
}

function formatPeriodRangeLabel(periods, singularLabel = "Period") {
  const normalized = [
    ...new Set((periods || []).map(normalizePeriodKey).filter(Boolean)),
  ].sort();

  if (normalized.length === 0) {
    return "";
  }

  if (normalized.length === 1) {
    return `${singularLabel}: ${normalized[0]}`;
  }

  return `Start Period: ${normalized[0]}  End Period: ${
    normalized[normalized.length - 1]
  }`;
}

function normalizePeriodStatus(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();

  return ["closed", "frozen", "locked"].includes(normalized);
}

function getPeriodValue(item) {
  if (typeof item === "string") {
    return normalizePeriodKey(item);
  }

  return normalizePeriodKey(
    item?.period ??
      item?.Period ??
      item?.accounting_period ??
      item?.Accounting_Period ??
      item?.accountingPeriod ??
      item?.period_value ??
      item?.month ??
      "",
  );
}

function getLockedValue(item) {
  const explicitStatus =
    item?.status ?? item?.period_status ?? item?.Period_Status ?? null;

  if (explicitStatus !== null && explicitStatus !== undefined) {
    return normalizePeriodStatus(explicitStatus);
  }

  return normalizeBoolean(
    item?.is_locked ??
      item?.Is_Locked ??
      item?.locked ??
      item?.Locked ??
      item?.isLocked ??
      item?.is_closed ??
      item?.Is_Closed ??
      false,
  );
}

function isEmptyRow(row) {
  const values = Object.values(row);

  /*
   * Ignore total/summary rows.
   */
  if (
    values.some(
      (value) =>
        value && value.toString().trim().toLowerCase().includes("total"),
    )
  ) {
    return true;
  }

  /*
   * A real numeric zero is NOT an empty value.
   *
   * Only blank/null/"-" values make a row empty.
   */
  return values.every((value) => {
    if (value === null || value === undefined) {
      return true;
    }

    const cleanValue = String(value).trim().replace(/[$,]/g, "");

    return cleanValue === "" || cleanValue === "-";
  });
}

// Preview-only totals; never modify the uploaded file or DQ rules.
function buildFinancialPreview(json, headers) {
  const detail = json.filter((row) => {
    const values = Object.values(row);
    const blank = values.every(
      (v) => v == null || ["", "-"].includes(String(v).trim()),
    );
    const hasInvoice = String(row.invoice ?? "").trim() !== "";
    const summary =
      !hasInvoice &&
      [
        row.customer_id,
        row.member_number,
        row.member_name,
        row.desc,
        row.invoice,
      ].some((v) =>
        /^(grand\s+total|sub\s*total|total)(\s*[:])?$/i.test(
          String(v ?? "").trim(),
        ),
      );
    return !blank && !summary;
  });
  function summarize(field) {
    let total = 0,
      missing = 0,
      invalid = 0,
      valid = 0;
    for (const row of detail) {
      let value = String(row[field] ?? "").trim();
      if (!value || value === "-") {
        missing++;
        continue;
      }
      value = value
        .replace(/^\((.*)\)$/, "-$1")
        .replace(/[$,]/g, "")
        .trim();
      if (
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
        !Number.isFinite(Number(value))
      ) {
        invalid++;
        continue;
      }
      total += Number(value);
      valid++;
    }
    return { total, missing, invalid, valid };
  }
  const columns = [
    ...SSP_HEADERS,
    ...headers.filter((h) => !SSP_HEADERS.includes(h)),
  ];
  return {
    headers: columns,
    rows: detail.map((row) =>
      columns.map((h) =>
        row[h] instanceof Date ? row[h].toISOString().slice(0, 10) : row[h],
      ),
    ),
    summary: {
      rowCount: detail.length,
      purchase: summarize("purchase_dollars"),
      caf: summarize("caf_dollars"),
    },
  };
}

function validateBusinessRules(file, data, headers) {
  const errors = [];

  const hasValue = (value) =>
    value !== null && value !== undefined && String(value).trim() !== "";

  // ====================================================================
  // REQUIRED FILE COLUMNS
  // ====================================================================

  REQUIRED_COLUMNS.forEach((field) => {
    if (!headers.includes(field)) {
      errors.push(`Row 1: Missing required field: ${field}`);
    }
  });

  /*
   * Address columns are conditional.
   *
   * Client DQ rule:
   * - If Member Address fields are supplied, Ship-To Address fields
   *   are not required.
   * - If Ship-To Address fields are supplied, Member Address fields
   *   are not required.
   * - At least one address group should exist in the uploaded file.
   */
  const hasAnyMemberAddressHeader = MEMBER_ADDRESS_FIELDS.some((field) =>
    headers.includes(field),
  );

  const hasAnyShipToAddressHeader = SHIP_TO_ADDRESS_FIELDS.some((field) =>
    headers.includes(field),
  );

  if (!hasAnyMemberAddressHeader && !hasAnyShipToAddressHeader) {
    errors.push(
      "Row 1: Missing address fields. Member Address or Ship-To Address fields are required.",
    );
  }

  // ====================================================================
  // ROW VALIDATION
  // ====================================================================

  data.forEach((row, index) => {
    if (isEmptyRow(row)) {
      return;
    }

    const rowNumber = index + 2;

    // ==================================================================
    // PURCHASE / CAF VALUES
    // ------------------------------------------------------------------
    // Important:
    // Blank values must remain blank/null for DQ purposes.
    // Do NOT convert blank values to zero.
    // ==================================================================

    const purchaseRaw = String(row.purchase_dollars ?? "")
      .replace(/[$,]/g, "")
      .trim();

    const cafRaw = String(row.caf ?? "")
      .replace(/[$,%]/g, "")
      .trim();

    const cafDollarsRaw = String(row.caf_dollars ?? "")
      .replace(/[$,]/g, "")
      .trim();

    const hasPurchaseValue = purchaseRaw !== "";

    const hasCafValue = cafRaw !== "";

    const hasCafDollarsValue = cafDollarsRaw !== "";

    const purchase = hasPurchaseValue ? Number(purchaseRaw) : null;

    const caf = hasCafValue ? Number(cafRaw) : null;

    const cafDollars = hasCafDollarsValue ? Number(cafDollarsRaw) : null;

    // ==================================================================
    // DQ CHANGE #1
    // IGNORE ONLY EXPLICIT ZERO-DOLLAR SALES LINES
    // ------------------------------------------------------------------
    // Client requirement:
    // If Purchase Dollars = 0 AND CAF Dollars = 0,
    // do not create DQ issues for this row.
    //
    // IMPORTANT:
    // Both values must actually be present.
    // Blank Purchase / CAF Dollars continue through other DQ rules
    // without generating missing-financial-value errors.
    // ==================================================================

    const isZeroDollarLine =
      hasPurchaseValue &&
      hasCafDollarsValue &&
      Number.isFinite(purchase) &&
      Number.isFinite(cafDollars) &&
      purchase === 0 &&
      cafDollars === 0;

    if (isZeroDollarLine) {
      return;
    }
    // ==================================================================
    // EXISTING CAF CALCULATION VALIDATION
    // ==================================================================

    /*
     * Existing uploaded templates store CAF as a decimal rate,
     * for example 0.05 for 5%.
     *
     * Only calculate CAF Dollars when all three values are actually
     * present and numeric. Missing financial values are permitted.
     */

    if (
      Number.isFinite(purchase) &&
      Number.isFinite(caf) &&
      Number.isFinite(cafDollars)
    ) {
      // Task #14: compare rounded amounts in integer cents.
      // Round negative amounts symmetrically (returns and reversals).
      const toCents = (amount) => {
        const scaled = Math.abs(amount) * 100;
        return Math.sign(amount) * Math.round(scaled + Number.EPSILON * scaled);
      };
      const expectedCents = toCents(purchase * caf);
      const submittedCents = toCents(cafDollars);
      const expected = expectedCents / 100;
      const rounded = submittedCents / 100;
      const differenceInCents = Math.abs(expectedCents - submittedCents);

      if (differenceInCents > 1) {
        errors.push(
          `Row ${rowNumber}: CAF Dollars mismatch ` +
            `(expected ${expected}, got ${rounded})`,
        );
      }
    }

    // ==================================================================
    // STANDARD REQUIRED FIELDS
    // ==================================================================

    REQUIRED_ROW_FIELDS.forEach((field) => {
      if (!hasValue(row[field])) {
        errors.push(`Row ${rowNumber}: Missing value for ${field}`);
      }
    });

    // ==================================================================
    // DQ CHANGE #2
    // MEMBER ADDRESS / SHIP-TO ADDRESS CONDITIONAL VALIDATION
    // ==================================================================

    const memberAddressValues = MEMBER_ADDRESS_FIELDS.map(
      (field) => row[field],
    );

    const shipToAddressValues = SHIP_TO_ADDRESS_FIELDS.map(
      (field) => row[field],
    );

    const hasAnyMemberAddress = memberAddressValues.some(hasValue);

    const hasAnyShipToAddress = shipToAddressValues.some(hasValue);

    /*
     * Neither address group has any value.
     */
    if (!hasAnyMemberAddress && !hasAnyShipToAddress) {
      errors.push(
        `Row ${rowNumber}: Member Address or Ship-To Address is required`,
      );

      return;
    }

    /*
     * If Member Address is used, validate only the Member Address group.
     * Do not create missing Ship-To DQ errors.
     */
    if (hasAnyMemberAddress) {
      MEMBER_ADDRESS_FIELDS.forEach((field) => {
        if (!hasValue(row[field])) {
          errors.push(`Row ${rowNumber}: Missing value for ${field}`);
        }
      });
    }

    /*
     * If Ship-To Address is used, validate only the Ship-To Address group.
     * Do not create missing Member Address DQ errors.
     */
    if (hasAnyShipToAddress) {
      SHIP_TO_ADDRESS_FIELDS.forEach((field) => {
        if (!hasValue(row[field])) {
          errors.push(`Row ${rowNumber}: Missing value for ${field}`);
        }
      });
    }
  });

  return errors;
}

/* ======================================================================
   MAIN COMPONENT
====================================================================== */

export default function UploadDashboard() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const msalAccount = useAccount();

  /* --------------------------------------------------------------------
     USER STATE
  -------------------------------------------------------------------- */

  const [user, setUser] = useState(() => {
    const savedUser = localStorage.getItem("userProfile");

    if (!savedUser) {
      return null;
    }

    try {
      return JSON.parse(savedUser);
    } catch {
      localStorage.removeItem("userProfile");
      return null;
    }
  });

  const isMsalUser = Boolean(msalAccount);

  const displayName = isMsalUser
    ? msalAccount?.name ||
      user?.display_name ||
      user?.username ||
      "Internal User"
    : user?.display_name || user?.username || user?.email || "User";

  const userType = isMsalUser
    ? "internal"
    : String(user?.user_type || "internal").toLowerCase();

  let roleFromClaims;

  if (msalAccount?.idTokenClaims) {
    const claims = msalAccount.idTokenClaims;

    roleFromClaims = claims?.roles?.[0] || claims?.role || undefined;
  }

  const roleText =
    userType === "bp"
      ? "Supplier"
      : `Internal – ${roleFromClaims || user?.role || "Admin"}`;

  const normalizedRole = String(roleFromClaims || user?.role || "")
    .toLowerCase()
    .trim();

  const canViewValidationDetails =
    userType === "internal" &&
    ["admin", "accounting", "ssp_admins"].includes(normalizedRole);

  /* --------------------------------------------------------------------
     REPORT-LEVEL STATE
  -------------------------------------------------------------------- */

  const [reportType, setReportType] = useState("Report");

  // Enhancement 2 - Report Received Date
  const [reportReceivedDate, setReportReceivedDate] = useState("");

  // Report Period(s): used for searching and reporting.
  // Report Period(s) are not controlled by accounting-period locks.
  const [reportPeriods, setReportPeriods] = useState([]);
  const [reportPeriodPicker, setReportPeriodPicker] = useState("");

  // Posting Period(s): accounting periods used for posting.
  // Locked-period validation applies only to these periods.
  // For a range, the ending month is sent as posting_period.
  const [postingPeriods, setPostingPeriods] = useState([]);
  const [postingPeriodPicker, setPostingPeriodPicker] = useState("");

  const [accountingPeriods, setAccountingPeriods] = useState([]);

  const [bpCode, setBpCode] = useState("");

  const [contractId, setContractId] = useState("");

  /* --------------------------------------------------------------------
     LOOKUP STATE
  -------------------------------------------------------------------- */

  const [supplierOptions, setSupplierOptions] = useState([]);

  const [contractOptions, setContractOptions] = useState([]);

  const [showSupplierOptions, setShowSupplierOptions] = useState(false);

  const [showContractOptions, setShowContractOptions] = useState(false);

  const [contractsLoading, setContractsLoading] = useState(false);

  /* --------------------------------------------------------------------
     UPLOAD STATE
  -------------------------------------------------------------------- */

  const [recentUploads, setRecentUploads] = useState([]);

  const [items, setItems] = useState([]);
  const [supplierTemplate, setSupplierTemplate] = useState("standard");
  const [selectedWorkbook, setSelectedWorkbook] = useState(null);
  const [selectedSheet, setSelectedSheet] = useState("");
  const [fileReadError, setFileReadError] = useState("");
  const [readingFile, setReadingFile] = useState(false);
  const uploadBusy = useRef(false);
  const [uploadInProgress, setUploadInProgress] = useState(false);

  const [lastUploaded, setLastUploaded] = useState(null);

  const [dragOver, setDragOver] = useState(false);

  const [isSubmittingZeroSales, setIsSubmittingZeroSales] = useState(false);

  const inputRef = useRef(null);

  /* --------------------------------------------------------------------
     LOCKED PERIODS
  -------------------------------------------------------------------- */

  const lockedPeriodSet = useMemo(
    () =>
      new Set(
        accountingPeriods
          .filter(getLockedValue)
          .map(getPeriodValue)
          .filter(Boolean),
      ),
    [accountingPeriods],
  );

  // ====================================================================
  // MOST RECENT LOCKED POSTING PERIOD
  // --------------------------------------------------------------------
  // Client requirement:
  // The Upload Dashboard should display only the most recent locked month.
  //
  // IMPORTANT:
  // lockedPeriodSet still contains ALL locked periods and continues to
  // prevent users from selecting any locked Posting Period.
  // ====================================================================

  const mostRecentLockedPeriod = useMemo(() => {
    const locked = accountingPeriods
      .filter(getLockedValue)
      .map(getPeriodValue)
      .filter(Boolean)
      .sort();

    if (locked.length === 0) {
      return null;
    }

    return locked[locked.length - 1];
  }, [accountingPeriods]);
  /* ====================================================================
     CONTRACTS FOR SUPPLIER
  ==================================================================== */

  const loadContractsForSupplier = useCallback(async (supplierCode) => {
    const normalizedSupplierCode = String(supplierCode || "").trim();

    setContractId("");
    setContractOptions([]);
    setShowContractOptions(false);

    if (!normalizedSupplierCode) {
      return;
    }

    setContractsLoading(true);

    try {
      const endpoint =
        "/uploads/lookups/contracts" +
        `?bp_code=${encodeURIComponent(normalizedSupplierCode)}`;

      const data = await apiFetch(apiUrl(endpoint));

      const contractItems = Array.isArray(data?.items) ? data.items : [];

      setContractOptions(contractItems);

      if (data?.default_contract_id) {
        setContractId(String(data.default_contract_id));
      } else if (contractItems.length > 0) {
        setContractId(String(contractItems[0].contract_id));
      }
    } catch (error) {
      console.error("Supplier contract lookup failed:", error);

      setContractOptions([]);
      setContractId("");
    } finally {
      setContractsLoading(false);
    }
  }, []);

  /* ====================================================================
     FETCH USER PROFILE
  ==================================================================== */

  const fetchUserProfile = useCallback(async () => {
    try {
      const data = await apiFetch(apiUrl("/me"));

      if (data?.user) {
        setUser(data.user);

        localStorage.setItem("userProfile", JSON.stringify(data.user));

        if (
          String(data.user?.user_type || "").toLowerCase() === "bp" &&
          data.user?.bp_code
        ) {
          const userBpCode = String(data.user.bp_code);

          setBpCode(userBpCode);

          await loadContractsForSupplier(userBpCode);
        }
      }
    } catch (error) {
      console.warn("User profile failed:", error);

      navigate("/login");
    }
  }, [loadContractsForSupplier, navigate]);

  /* ====================================================================
     FETCH RECENT UPLOADS
  ==================================================================== */

  const fetchRecentUploads = useCallback(async () => {
    try {
      const data = await apiFetch(apiUrl("/uploads/recent"));

      setRecentUploads(Array.isArray(data?.items) ? data.items : []);
    } catch (error) {
      console.error("Failed to fetch recent uploads:", error);
    }
  }, []);

  /* ====================================================================
     FETCH ACCOUNTING PERIODS
  ==================================================================== */

  const fetchAccountingPeriods = useCallback(async () => {
    try {
      /*
       * Use the same endpoint as Create Manual Report so both pages
       * use one accounting-period source of truth.
       */
      const data = await apiFetch(apiUrl("/reports/accounting-periods"));

      if (!data) {
        throw new Error("Your session may have expired. Please sign in again.");
      }

      const periodItems = Array.isArray(data?.periods)
        ? data.periods
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.accounting_periods)
            ? data.accounting_periods
            : Array.isArray(data?.rows)
              ? data.rows
              : Array.isArray(data)
                ? data
                : [];

      console.log("Upload accounting-period API response:", data);

      console.log(
        "Upload normalized accounting periods:",
        periodItems.map((item) => ({
          period: getPeriodValue(item),
          locked: getLockedValue(item),
          original: item,
        })),
      );

      setAccountingPeriods(periodItems);
    } catch (error) {
      console.error("Failed to fetch accounting periods:", error);

      setAccountingPeriods([]);
    }
  }, []);

  /* ====================================================================
     INITIAL LOAD
  ==================================================================== */

  useEffect(() => {
    fetchUserProfile();
    fetchRecentUploads();
    fetchAccountingPeriods();

    const recentUploadsInterval = setInterval(fetchRecentUploads, 30000);

    const accountingPeriodsInterval = setInterval(
      fetchAccountingPeriods,
      60000,
    );

    return () => {
      clearInterval(recentUploadsInterval);
      clearInterval(accountingPeriodsInterval);
    };
  }, [fetchUserProfile, fetchRecentUploads, fetchAccountingPeriods]);

  /* ====================================================================
     AZURE UPLOAD
  ==================================================================== */

  async function uploadToAzure(file, currentUser, onProgress) {
    if (!SAS_URL) {
      throw new Error("Missing Azure Blob SAS URL");
    }

    const container = new ContainerClient(SAS_URL);

    const blobClient = container.getBlockBlobClient(buildBlobPath(file));

    await blobClient.uploadData(file, {
      blobHTTPHeaders: {
        blobContentType: file.type || "application/octet-stream",
      },

      metadata: {
        uploadedBy: currentUser?.username || currentUser?.email || displayName,

        userType,

        bpCode: currentUser?.bp_code || bpCode || "N/A",

        uploadedAt: new Date().toISOString(),

        source: "excel-ui",
      },

      onProgress: (event) => {
        const progress = Math.round((event.loadedBytes / file.size) * 100);

        onProgress(progress);
      },
    });

    return blobClient.url;
  }

  /* ====================================================================
     PERIOD HANDLERS
  ==================================================================== */

  const addReportPeriod = () => {
    const selectedPeriod = normalizePeriodKey(reportPeriodPicker);

    if (!selectedPeriod) {
      toast({
        title: "Report Period required",
        description: "Please choose a report month before clicking Add.",
        variant: "destructive",
      });
      return;
    }

    setReportPeriods((previousPeriods) => {
      if (previousPeriods.includes(selectedPeriod)) {
        toast({
          title: "Report Period already selected",
          description: `${selectedPeriod} has already been added.`,
        });

        return previousPeriods;
      }

      return [...previousPeriods, selectedPeriod].sort();
    });

    setReportPeriodPicker("");
  };

  const removeReportPeriod = (periodToRemove) => {
    setReportPeriods((previousPeriods) =>
      previousPeriods.filter((period) => period !== periodToRemove),
    );
  };

  const addPostingPeriod = () => {
    const selectedPeriod = normalizePeriodKey(postingPeriodPicker);

    if (!selectedPeriod) {
      toast({
        title: "Posting Period required",
        description: "Please choose a posting month before clicking Add.",
        variant: "destructive",
      });
      return;
    }

    if (lockedPeriodSet.has(selectedPeriod)) {
      toast({
        title: "Posting Period is locked",
        description: `${selectedPeriod} is locked and cannot be selected.`,
        variant: "destructive",
      });
      return;
    }

    setPostingPeriods((previousPeriods) => {
      if (previousPeriods.includes(selectedPeriod)) {
        toast({
          title: "Posting Period already selected",
          description: `${selectedPeriod} has already been added.`,
        });

        return previousPeriods;
      }

      return [...previousPeriods, selectedPeriod].sort();
    });

    setPostingPeriodPicker("");
  };

  const removePostingPeriod = (periodToRemove) => {
    setPostingPeriods((previousPeriods) =>
      previousPeriods.filter((period) => period !== periodToRemove),
    );
  };

  const postingPeriod = useMemo(() => {
    if (postingPeriods.length === 0) {
      return null;
    }

    const sortedPostingPeriods = [...postingPeriods].sort();
    return sortedPostingPeriods[sortedPostingPeriods.length - 1];
  }, [postingPeriods]);

  const reportPeriodDisplay = useMemo(
    () => formatPeriodRangeLabel(reportPeriods, "Report Period"),
    [reportPeriods],
  );

  const postingPeriodDisplay = useMemo(
    () => formatPeriodRangeLabel(postingPeriods, "Posting Period"),
    [postingPeriods],
  );

  /* ====================================================================
     SUPPLIER SEARCH
  ==================================================================== */

  const searchSuppliers = async (value) => {
    setBpCode(value);

    setContractId("");
    setContractOptions([]);
    setShowContractOptions(false);

    if (!value || value.trim().length < 1) {
      setSupplierOptions([]);
      setShowSupplierOptions(false);
      return;
    }

    try {
      const endpoint =
        "/uploads/lookups/suppliers" + `?q=${encodeURIComponent(value)}`;

      const data = await apiFetch(apiUrl(endpoint));

      setSupplierOptions(Array.isArray(data?.items) ? data.items : []);

      setShowSupplierOptions(true);
    } catch (error) {
      console.error("Supplier lookup failed:", error);

      setSupplierOptions([]);
      setShowSupplierOptions(false);
    }
  };

  const selectSupplier = async (supplier) => {
    const selectedCode = String(supplier?.bp_code || "").trim();

    setBpCode(selectedCode);
    setShowSupplierOptions(false);

    await loadContractsForSupplier(selectedCode);
  };

  /* ====================================================================
     CONTRACT SEARCH
  ==================================================================== */

  const searchContracts = async (value) => {
    setContractId(value);

    const selectedSupplierCode =
      userType === "bp" ? user?.bp_code || bpCode : bpCode;

    if (!selectedSupplierCode) {
      setContractOptions([]);
      setShowContractOptions(false);
      return;
    }

    try {
      const endpoint =
        "/uploads/lookups/contracts" +
        `?bp_code=${encodeURIComponent(selectedSupplierCode)}` +
        `&q=${encodeURIComponent(value || "")}`;

      const data = await apiFetch(apiUrl(endpoint));

      setContractOptions(Array.isArray(data?.items) ? data.items : []);

      setShowContractOptions(true);
    } catch (error) {
      console.error("Contract lookup failed:", error);

      setContractOptions([]);
      setShowContractOptions(false);
    }
  };

  /* ====================================================================
     FILE SELECTION
  ==================================================================== */

  const processSheet = (workbook, file, sheetName, template) => {
    setItems([]);
    setFileReadError("");
    setSelectedSheet(sheetName);
    if (!sheetName) return;
    try {
      const prepared = prepareWorksheet(workbook, sheetName, template, file);
      const { json, headers } = prepared;
      const errors = validateBusinessRules(prepared.file, json, headers);
      setItems([
        {
          id: Date.now(),
          file: prepared.file,
          name: prepared.file.name,
          sizeMB: bytesToMB(prepared.file.size),
          status: errors.length ? "error" : "ready",
          progress: 0,
          validation: { ok: !errors.length, errors, rowCount: json.length },
          preview: buildFinancialPreview(json, headers),
          error: errors.length ? "Validation failed" : null,
        },
      ]);
    } catch (error) {
      setFileReadError(error.message);
    }
  };

  const onFiles = async (files) => {
    if (!files?.length || uploadBusy.current || readingFile) return;
    const file = files[0];
    setItems([]);
    setLastUploaded(null);
    setSelectedWorkbook(null);
    setSelectedSheet("");
    setFileReadError("");
    if (inputRef.current) inputRef.current.value = "";
    if (!ACCEPT.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      setFileReadError("Only Excel or CSV files are allowed.");
      return;
    }
    if (bytesToMB(file.size) > MAX_FILE_SIZE_MB) {
      setFileReadError("Maximum file size is 50 MB.");
      return;
    }
    setReadingFile(true);
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), {
        type: "array",
        cellDates: true,
        raw: true,
      });
      setSelectedWorkbook({ workbook, file });
      if (workbook.SheetNames.length === 1)
        processSheet(workbook, file, workbook.SheetNames[0], supplierTemplate);
    } catch (error) {
      setFileReadError(error.message);
    } finally {
      setReadingFile(false);
    }
  };

  /* ====================================================================
     VALIDATE REPORT SELECTIONS
  ==================================================================== */

  const validateReportSelections = () => {
    if (reportPeriods.length === 0) {
      toast({
        title: "Report Period required",
        description:
          "Please select at least one Report Period before submitting.",
        variant: "destructive",
      });
      return false;
    }

    if (postingPeriods.length === 0) {
      toast({
        title: "Posting Period required",
        description:
          "Please select at least one Posting Period before submitting.",
        variant: "destructive",
      });
      return false;
    }

    const lockedSelections = postingPeriods.filter((period) =>
      lockedPeriodSet.has(period),
    );

    if (lockedSelections.length > 0) {
      toast({
        title: "Locked Posting Period selected",
        description:
          "Remove the locked posting period(s): " + lockedSelections.join(", "),
        variant: "destructive",
      });
      return false;
    }

    return true;
  };

  /* ====================================================================
     START UPLOAD
  ==================================================================== */

  const startUpload = async (itemId, isZeroSales = false) => {
    if (uploadBusy.current || readingFile) return;
    uploadBusy.current = true;
    setUploadInProgress(true);
    try {
      const item = items.find((currentItem) => currentItem.id === itemId);

      if (!item && !isZeroSales) {
        toast({
          title: "No file selected",
          description: "Please select a file before uploading.",
          variant: "destructive",
        });

        return;
      }

      if (!validateReportSelections()) {
        return;
      }

      const resolvedBpCode =
        userType === "bp" ? user?.bp_code || bpCode || null : bpCode || null;

      let uploadedUrl = null;

      if (isZeroSales) {
        setIsSubmittingZeroSales(true);
      }

      if (!isZeroSales) {
        setItems((previousItems) =>
          previousItems.map((currentItem) =>
            currentItem.id === item.id
              ? {
                  ...currentItem,
                  status: "uploading",
                  progress: 0,
                }
              : currentItem,
          ),
        );

        uploadedUrl = await uploadToAzure(item.file, user, (progress) => {
          setItems((previousItems) =>
            previousItems.map((currentItem) =>
              currentItem.id === item.id
                ? {
                    ...currentItem,
                    status: "uploading",
                    progress,
                  }
                : currentItem,
            ),
          );
        });
      }

      await apiFetch(apiUrl("/uploads/register"), {
        method: "POST",

        body: JSON.stringify({
          filename: isZeroSales ? "ZERO_SALES" : item.name,

          report_type: isZeroSales ? "Zero Sales" : reportType,

          note: isZeroSales ? "Zero Sales Declaration" : "",

          // Enhancement 2 - Report Received Date
          report_received_date: reportReceivedDate || null,

          // New period model:
          // - report_periods are used for searching/reporting.
          // - posting_period is the ending posting period and drives NetSuite.
          // - posting_periods preserves the selected posting range.
          report_periods: reportPeriods,
          posting_period: postingPeriod,
          posting_periods: postingPeriods,

          bp_code: resolvedBpCode,

          contract_id: contractId || null,
        }),
      });

      if (!isZeroSales) {
        setItems((previousItems) =>
          previousItems.map((currentItem) =>
            currentItem.id === item.id
              ? {
                  ...currentItem,
                  status: "processing",
                  progress: 100,
                }
              : currentItem,
          ),
        );
      }

      if (item?.validation?.errors?.length > 0) {
        console.warn(
          "Validation issues found. Upload will continue and email will be sent.",
        );

        try {
          await apiFetch(apiUrl("/notify-accounting"), {
            method: "POST",

            body: JSON.stringify({
              fileName: item.name,

              uploadedBy: displayName,

              errors: item.validation.errors.slice(0, 200),
            }),
          });
        } catch (emailError) {
          console.warn(
            "Validation email failed, but upload completed:",
            emailError,
          );
        }
      }

      await fetchRecentUploads();

      setLastUploaded({
        name: isZeroSales ? "Zero Sales Declaration" : item.name,

        url: uploadedUrl,
      });

      /*
       * Clear report-level fields only after the upload/register request
       * and any validation notification have completed successfully.
       *
       * Supplier users keep their login-assigned supplier code.
       * Internal users receive a completely cleared Supplier field.
       */
      setReportType("Report");
      setReportReceivedDate("");
      setReportPeriods([]);
      setReportPeriodPicker("");
      setPostingPeriods([]);
      setPostingPeriodPicker("");
      setContractId("");
      setContractOptions([]);
      setShowContractOptions(false);
      setSupplierOptions([]);
      setShowSupplierOptions(false);

      if (userType !== "bp") {
        setBpCode("");
      }

      if (!isZeroSales) {
        setItems([]);
        setSelectedWorkbook(null);
        setSelectedSheet("");
        setSupplierTemplate("standard");
      }

      toast({
        title:
          item?.validation?.errors?.length > 0
            ? "Upload completed with validation issues"
            : "Upload successful",

        description:
          item?.validation?.errors?.length > 0
            ? "File uploaded. Error details have been emailed."
            : isZeroSales
              ? "Zero Sales Declaration was submitted successfully."
              : undefined,
      });
    } catch (error) {
      console.error("Upload failed:", error);

      toast({
        title: "Upload failed",

        description: error?.message || "An unexpected error occurred.",

        variant: "destructive",
      });
    } finally {
      setIsSubmittingZeroSales(false);
      uploadBusy.current = false;
      setUploadInProgress(false);
    }
  };

  const disabled = !SAS_URL || readingFile || uploadInProgress;

  const selectedPostingPickerPeriod = normalizePeriodKey(postingPeriodPicker);

  const postingPeriodPickerStatus = useMemo(() => {
    if (!selectedPostingPickerPeriod) {
      return null;
    }

    if (lockedPeriodSet.has(selectedPostingPickerPeriod)) {
      return {
        type: "locked",
        label: "Locked",
        message: "Reports cannot be posted to this accounting period.",
      };
    }

    return {
      type: "open",
      label: "Open",
      message: "This accounting period is available for posting.",
    };
  }, [lockedPeriodSet, selectedPostingPickerPeriod]);

  /* ====================================================================
     UI
  ==================================================================== */

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-50 via-sky-50 to-indigo-50">
      {/* PAGE HEADER */}
      <header className="bg-gradient-to-r from-indigo-600 to-emerald-600 px-4 py-5 text-white sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-[1600px]">
          <h1 className="text-xl font-bold sm:text-2xl">
            Excel Upload Dashboard
          </h1>

          <p className="mt-1 text-sm text-white/85">
            Logged in as: <strong>{displayName}</strong> ({roleText})
          </p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1600px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* ==============================================================
            REPORT DETAILS — FULL WIDTH
        ============================================================== */}
        <section className="relative z-30 overflow-visible rounded-2xl border border-slate-200 bg-white shadow-md">
          <div className="border-b border-slate-200 bg-gradient-to-r from-slate-50 to-white px-5 py-4">
            <h2 className="text-lg font-bold tracking-tight text-emerald-700">
              Report Details
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              Provide report-level details, Report Period(s), and Posting
              Period(s) before uploading a report, accrual, or Zero Sales
              Declaration.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 p-5 sm:grid-cols-2 xl:grid-cols-3">
            {/* UPLOAD TYPE */}
            <div className="min-w-0">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Upload Type
              </label>

              <select
                value={reportType}
                onChange={(event) => setReportType(event.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              >
                <option value="Report">Report</option>

                <option value="Accrual">Accrual</option>
              </select>

              <p className="mt-1.5 text-xs leading-5 text-slate-500">
                Select whether the uploaded file is a standard report or an
                accrual.
              </p>
            </div>

            {/* REPORT PERIOD(S) */}
            <div className="min-w-0">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Report Period(s)
                <span className="ml-1 text-red-500">*</span>
              </label>

              <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <input
                  type="month"
                  value={reportPeriodPicker}
                  onChange={(event) =>
                    setReportPeriodPicker(event.target.value)
                  }
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />

                <button
                  type="button"
                  onClick={addReportPeriod}
                  disabled={!normalizePeriodKey(reportPeriodPicker)}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </div>

              {reportPeriods.length > 0 ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {reportPeriods.map((selectedPeriod) => (
                      <span
                        key={selectedPeriod}
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-medium text-sky-800"
                      >
                        <span className="truncate">{selectedPeriod}</span>

                        <button
                          type="button"
                          onClick={() => removeReportPeriod(selectedPeriod)}
                          className="shrink-0 rounded-full p-0.5 hover:bg-sky-200"
                          aria-label={`Remove ${selectedPeriod}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-800">
                    {reportPeriodDisplay}
                  </div>
                </>
              ) : (
                <p className="mt-1.5 text-xs text-slate-500">
                  Select one month or add multiple months for a Report Period
                  range. Report Periods are used for searching and reporting and
                  are not locked.
                </p>
              )}
            </div>

            {/* POSTING PERIOD(S) */}
            <div className="min-w-0">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Posting Period(s)
                <span className="ml-1 text-red-500">*</span>
              </label>

              <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <input
                  type="month"
                  value={postingPeriodPicker}
                  onChange={(event) =>
                    setPostingPeriodPicker(event.target.value)
                  }
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />

                <button
                  type="button"
                  onClick={addPostingPeriod}
                  disabled={
                    !selectedPostingPickerPeriod ||
                    lockedPeriodSet.has(selectedPostingPickerPeriod)
                  }
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </div>

              {postingPeriodPickerStatus && (
                <div
                  className={`mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                    postingPeriodPickerStatus.type === "open"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  {postingPeriodPickerStatus.type === "locked" && (
                    <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}

                  <span>
                    <strong>{postingPeriodPickerStatus.label}:</strong>{" "}
                    {postingPeriodPickerStatus.message}
                  </span>
                </div>
              )}

              {postingPeriods.length > 0 ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {postingPeriods.map((selectedPeriod) => (
                      <span
                        key={selectedPeriod}
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800"
                      >
                        <span className="truncate">{selectedPeriod}</span>

                        <button
                          type="button"
                          onClick={() => removePostingPeriod(selectedPeriod)}
                          className="shrink-0 rounded-full p-0.5 hover:bg-emerald-200"
                          aria-label={`Remove ${selectedPeriod}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                    {postingPeriodDisplay}
                    {postingPeriods.length > 1 && postingPeriod && (
                      <span className="mt-1 block">
                        NetSuite Posting Period: {postingPeriod}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p className="mt-1.5 text-xs text-slate-500">
                  Select one month or add multiple months for a Posting Period
                  range. The ending month is used as the NetSuite posting
                  period.
                </p>
              )}

              {mostRecentLockedPeriod && (
                <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-slate-100 p-2 text-xs text-slate-600">
                  <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" />

                  <span className="min-w-0 break-words">
                    Most recent locked posting period: {mostRecentLockedPeriod}
                  </span>
                </div>
              )}
            </div>

            {/* SUPPLIER */}
            <div className="relative min-w-0">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Supplier
              </label>

              <input
                type="text"
                value={
                  userType === "bp" ? user?.bp_code || bpCode || "" : bpCode
                }
                onChange={(event) => searchSuppliers(event.target.value)}
                onFocus={() => {
                  if (supplierOptions.length > 0) {
                    setShowSupplierOptions(true);
                  }
                }}
                onBlur={() => {
                  setTimeout(() => setShowSupplierOptions(false), 200);
                }}
                disabled={userType === "bp"}
                placeholder={
                  userType === "bp"
                    ? "Auto-filled from login"
                    : "Type Supplier ID or Name"
                }
                className={`w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 ${
                  userType === "bp"
                    ? "cursor-not-allowed bg-slate-100 text-slate-500"
                    : "bg-white"
                }`}
              />

              {showSupplierOptions &&
                userType !== "bp" &&
                supplierOptions.length > 0 && (
                  <div className="absolute left-0 right-0 z-[9999] mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
                    {supplierOptions.map((supplier) => (
                      <button
                        key={supplier.bp_code}
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectSupplier(supplier)}
                        className="block w-full px-3 py-2.5 text-left text-sm hover:bg-emerald-50"
                      >
                        {supplier.display_name || supplier.bp_code}
                      </button>
                    ))}
                  </div>
                )}
            </div>

            {/* CONTRACT */}
            <div className="relative min-w-0">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Contract ID
              </label>

              <input
                type="text"
                value={contractId}
                onChange={(event) => searchContracts(event.target.value)}
                onFocus={() => {
                  if (contractOptions.length > 0) {
                    setShowContractOptions(true);
                  }
                }}
                onBlur={() => {
                  setTimeout(() => setShowContractOptions(false), 200);
                }}
                disabled={!bpCode || contractsLoading}
                placeholder={
                  contractsLoading
                    ? "Loading contracts..."
                    : bpCode
                      ? "Type Contract ID"
                      : "Select Supplier first"
                }
                className={`w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 ${
                  !bpCode || contractsLoading
                    ? "cursor-not-allowed bg-slate-100 text-slate-500"
                    : "bg-white"
                }`}
              />

              {showContractOptions && contractOptions.length > 0 && (
                <div className="absolute left-0 right-0 z-[9999] mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
                  {contractOptions.map((contract) => (
                    <button
                      key={contract.contract_id}
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setContractId(String(contract.contract_id));

                        setShowContractOptions(false);
                      }}
                      className="block w-full px-3 py-2.5 text-left text-sm hover:bg-emerald-50"
                    >
                      <span className="font-medium">
                        {contract.contract_id}
                      </span>

                      {contract.is_default && (
                        <span className="ml-2 rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                          Newest
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {bpCode &&
                !contractsLoading &&
                contractOptions.length === 0 &&
                !contractId && (
                  <p className="mt-1.5 text-xs text-amber-600">
                    No active contracts were found for this supplier.
                  </p>
                )}
            </div>

            {/* REPORT RECEIVED DATE */}
            <div className="min-w-0">
              <label
                htmlFor="reportReceivedDate"
                className="mb-1 block text-sm font-medium text-slate-700"
              >
                Report Received Date
              </label>

              <input
                id="reportReceivedDate"
                type="date"
                value={reportReceivedDate}
                onChange={(event) => setReportReceivedDate(event.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              />

              <p className="mt-1.5 text-xs leading-5 text-slate-500">
                Enter the date the report was received from the supplier.
              </p>
            </div>
          </div>
        </section>

        {/* ==============================================================
            FULL-WIDTH UPLOAD AND PREVIEW
        ============================================================== */}
        <div className="flex min-w-0 flex-col gap-6">
          {/* UPLOAD AND PREVIEW */}
          <div className="min-w-0 space-y-6">
            {/* UPLOAD CARD */}
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-md">
              <div className="border-b border-slate-200 bg-gradient-to-r from-slate-50 to-white px-5 py-4">
                <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight text-emerald-700">
                  <Upload className="h-5 w-5" />
                  Upload Files
                </h2>

                <p className="mt-1 text-sm text-slate-500">
                  Drag and drop your Excel or CSV file, or click Browse.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2 md:items-start">
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">
                    Supplier Template
                  </label>
                  <select
                    value={supplierTemplate}
                    disabled={readingFile || uploadInProgress}
                    onChange={(event) => {
                      setSupplierTemplate(event.target.value);
                      setItems([]);
                      setSelectedWorkbook(null);
                      setSelectedSheet("");
                      setFileReadError("");
                    }}
                    className="mb-4 w-full rounded-lg border border-slate-300 p-2 text-sm"
                  >
                    <option value="standard">Standard SSP Template</option>
                    <option value="bh">B&amp;H Supplier Template</option>
                    <option value="grainger">Grainger Supplier Template</option>
                  </select>
                </div>
                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();

                    setDragOver(false);

                    onFiles(event.dataTransfer.files);
                  }}
                  className={`rounded-2xl border-2 border-dashed px-4 py-4 text-center transition sm:px-8 ${
                    dragOver
                      ? "border-emerald-500 bg-emerald-50 shadow-inner"
                      : "border-slate-300 bg-slate-50/40 hover:border-emerald-300 hover:bg-emerald-50/30"
                  }`}
                >
                  <div className="flex flex-col items-center gap-3">
                    <FileSpreadsheet className="h-8 w-8 text-emerald-600" />

                    <p className="text-sm text-slate-500">Drop file here, or</p>

                    <button
                      type="button"
                      onClick={() => inputRef.current?.click()}
                      disabled={disabled}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <CloudUpload className="h-4 w-4" />
                      Browse…
                    </button>

                    <p className="text-xs text-slate-400">
                      Excel or CSV, maximum {MAX_FILE_SIZE_MB} MB
                    </p>

                    <input
                      ref={inputRef}
                      type="file"
                      accept={ACCEPT.join(",")}
                      className="hidden"
                      onChange={(event) => onFiles(event.target.files)}
                    />
                  </div>
                </div>
                {readingFile && (
                  <p className="mt-3 text-sm">Reading workbook…</p>
                )}
                {selectedWorkbook && (
                  <div className="mt-4">
                    <p className="break-all text-xs text-slate-500">
                      Source: {selectedWorkbook.file.name}
                    </p>
                    <label className="mt-2 block text-sm font-medium">
                      Select Excel Worksheet
                    </label>
                    <select
                      value={selectedSheet}
                      disabled={uploadInProgress || readingFile}
                      onChange={(event) =>
                        processSheet(
                          selectedWorkbook.workbook,
                          selectedWorkbook.file,
                          event.target.value,
                          supplierTemplate,
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 p-2 text-sm"
                    >
                      <option value="">Select worksheet</option>
                      {selectedWorkbook.workbook.SheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {fileReadError && (
                  <p role="alert" className="mt-3 text-sm text-red-600">
                    {fileReadError}
                  </p>
                )}
              </div>
            </section>

            {/* ZERO SALES */}
            <button
              type="button"
              onClick={() => startUpload(null, true)}
              disabled={
                isSubmittingZeroSales || uploadInProgress || readingFile
              }
              className="flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 font-semibold text-white shadow hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FileX className="h-4 w-4" />

              {isSubmittingZeroSales
                ? "Submitting..."
                : "Submit Zero Sales Declaration"}
            </button>

            {/* LAST UPLOAD */}
            {lastUploaded && (
              <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-800 shadow sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold">Upload successful</p>

                  <p className="truncate text-sm">{lastUploaded.name}</p>
                </div>

                {lastUploaded.url && (
                  <a
                    href={lastUploaded.url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-sm text-emerald-700 underline"
                  >
                    View in Azure
                  </a>
                )}
              </div>
            )}

            {/* PREVIEW */}
            {items.length > 0 && (
              <div className="min-w-0 overflow-hidden">
                <FilePreviewCard
                  key={items[0].id}
                  item={items[0]}
                  onUpload={() => startUpload(items[0].id)}
                  disabled={disabled}
                  userType={userType}
                  canViewValidationDetails={canViewValidationDetails}
                  userGroups={user?.groups || user?.roles || []}
                />
              </div>
            )}
          </div>

          {/* RECENT UPLOADS — FULL WIDTH */}
          <div className="min-w-0 overflow-hidden">
            <RecentUploadsCard uploads={recentUploads} />
          </div>
        </div>
      </main>
    </div>
  );
}
