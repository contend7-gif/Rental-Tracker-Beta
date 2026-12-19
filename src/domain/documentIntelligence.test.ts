import test from "node:test";
import assert from "node:assert/strict";
import {
  documentNeedsIndexing,
  documentNeedsOcr,
  documentNeedsTags,
  documentSupportsAutomaticOcr,
  inferDocumentExpenseSuggestion,
  inferDocumentExtractedFields,
  inferDocumentLinkSuggestions,
  inferDocumentTags,
  inferDocumentTagSuggestions,
  inferDocumentUtilitySections,
  inferDocumentWorkOrderSuggestion,
  normalizeDocumentOcrStatus,
  normalizeExtractedDocumentText,
  suggestDocumentType,
} from "./documentIntelligence.ts";
import { DOCUMENT_OCR_FIXTURES } from "./documentOcrFixtures.ts";

test("documentNeedsTags and documentNeedsIndexing flag missing metadata", () => {
  assert.equal(documentNeedsTags({ tags: [] }), true);
  assert.equal(documentNeedsTags({ tags: ["lease"] }), false);
  assert.equal(documentNeedsIndexing({ extractedText: "" }), true);
  assert.equal(documentNeedsIndexing({ extractedText: "Signed lease text" }), false);
});

test("normalizeDocumentOcrStatus favors completed when extracted text exists", () => {
  assert.equal(normalizeDocumentOcrStatus("pending", "recognized text"), "completed");
  assert.equal(normalizeDocumentOcrStatus("pending", ""), "pending");
  assert.equal(normalizeDocumentOcrStatus("", ""), "not_needed");
  assert.equal(documentNeedsOcr({ ocrStatus: "pending", extractedText: "" }), true);
  assert.equal(documentNeedsOcr({ ocrStatus: "completed", extractedText: "recognized" }), false);
});

test("suggestDocumentType recognizes common scanned document types", () => {
  assert.equal(suggestDocumentType("Lease-102.pdf", "application/pdf"), "Lease PDF");
  assert.equal(suggestDocumentType("Vendor-Invoice.jpg", "image/jpeg"), "Invoice");
  assert.equal(suggestDocumentType("UnknownScan.png", "image/png"), "Scanned Image");
});

test("documentSupportsAutomaticOcr recognizes supported pdf and image types", () => {
  assert.equal(documentSupportsAutomaticOcr("lease.pdf", "application/pdf"), true);
  assert.equal(documentSupportsAutomaticOcr("invoice.jpeg", "image/jpeg"), true);
  assert.equal(documentSupportsAutomaticOcr("inspection.webp", "image/webp"), true);
  assert.equal(documentSupportsAutomaticOcr("notes.txt", "text/plain"), false);
  assert.equal(documentSupportsAutomaticOcr("scan-without-mime.png", ""), true);
});

test("normalizeExtractedDocumentText trims noisy OCR spacing", () => {
  assert.equal(
    normalizeExtractedDocumentText(" Rent due\r\n\r\n\r\n  $1350\u000c"),
    "Rent due\n\n$1350",
  );
});

test("normalizeExtractedDocumentText adds structure to noisy utility OCR", () => {
  const normalized = normalizeExtractedDocumentText(
    "Billing Date 3/31 /2026 Page 2 of 3 Account ACCT-TEST-001 Total For: 101 EXAMPLE AVE Charge 7.76 18.90 4.87 83.55",
  );

  assert.match(normalized, /Billing Date:?\s*3\/31\/2026/i);
  assert.match(normalized, /\nPage 2 of 3\n/i);
  assert.match(normalized, /\nAccount ACCT-TEST-001\n/i);
  assert.match(normalized, /\nTotal For: 101 EXAMPLE AVE\n/i);
  assert.match(normalized, /\nCharge 7\.76 18\.90 4\.87 83\.55/i);
});

test("inferDocumentTags suggests lease and tenant context tags", () => {
  const tags = inferDocumentTags({
    document: { name: "Lease-102-Renewal.pdf", type: "Lease PDF", tags: [] },
    lease: { id: "l1", tenantName: "Jordan Lee", unit: "102", propertyId: "p1" },
  });

  assert.ok(tags.includes("lease"));
  assert.ok(tags.includes("lease pdf"));
  assert.ok(tags.includes("tenant"));
  assert.ok(tags.includes("jordan lee"));
  assert.ok(tags.includes("unit-102"));
});

test("inferDocumentTags suggests OCR-derived tags from indexed text", () => {
  const tags = inferDocumentTags({
    document: {
      name: "scan001.pdf",
      type: "Scanned PDF",
      tags: [],
      extractedText: "Residential lease renewal for Apartment 12B. Monthly rent is $1,350 and security deposit remains on file.",
    },
  });

  assert.ok(tags.includes("scan"));
  assert.ok(tags.includes("lease"));
  assert.ok(tags.includes("renewal"));
  assert.ok(tags.includes("rent"));
  assert.ok(tags.includes("security deposit"));
  assert.ok(tags.includes("unit-12b"));
});

test("inferDocumentTagSuggestions matches vendor, tenant, and property from OCR text with source labels", () => {
  const suggestions = inferDocumentTagSuggestions({
    document: {
      name: "scan001.pdf",
      type: "Scanned PDF",
      tags: [],
      extractedText: "Rapid Rooter Plumbing completed work at 101 Example Ave for Jordan Lee in Unit 102.",
    },
    candidateVendors: [{ name: "Rapid Rooter Plumbing" }, { name: "Blue Sky Electric" }],
    candidateLeases: [{ id: "l1", tenantName: "Jordan Lee", unit: "102", propertyId: "p1" }],
    candidateProperties: [{ id: "p1", name: "Oak Duplex", address: "101 Example Ave" }],
  });

  const byTag = Object.fromEntries(suggestions.map((suggestion) => [suggestion.tag, suggestion.sources.join(",")]));
  assert.equal(byTag["rapid rooter plumbing"], "ocr_match");
  assert.equal(byTag["vendor"], "ocr_match");
  assert.equal(byTag["jordan lee"], "ocr_match");
  assert.equal(byTag["tenant"], "ocr_match");
  assert.equal(byTag["oak duplex"], "ocr_match");
  assert.ok(byTag["unit-102"].includes("ocr"));
});

test("inferDocumentLinkSuggestions suggests lease, work order, and transaction links from OCR text", () => {
  const suggestions = inferDocumentLinkSuggestions({
    document: {
      name: "scan001.pdf",
      type: "Scanned PDF",
      tags: [],
      extractedText: "Rapid Rooter Plumbing invoice for Jordan Lee at 101 Example Ave Apt 102. Kitchen sink leak repair complete.",
    },
    candidateProperties: [{ id: "p1", name: "Oak Duplex", address: "101 Example Ave" }],
    candidateLeases: [{ id: "l1", tenantName: "Jordan Lee", unit: "102", propertyId: "p1" }],
    candidateTransactions: [{ id: "t1", date: "2026-03-12", vendor: "Rapid Rooter Plumbing", category: "Repairs", description: "Kitchen sink leak repair", unit: "102", propertyId: "p1", type: "Expense", amount: 460 }],
    candidateWorkOrders: [{ id: "wo1", title: "Kitchen sink leak", description: "Repair under sink in unit 102", unit: "102", propertyId: "p1", priority: "High", vendorName: "Rapid Rooter Plumbing" }],
  });

  const leaseSuggestion = suggestions.find((suggestion) => suggestion.kind === "lease");
  const transactionSuggestion = suggestions.find((suggestion) => suggestion.kind === "transaction");
  const workOrderSuggestion = suggestions.find((suggestion) => suggestion.kind === "workOrder");

  assert.equal(leaseSuggestion?.id, "l1");
  assert.equal(leaseSuggestion?.confidence, "high");
  assert.equal(transactionSuggestion?.id, "t1");
  assert.equal(workOrderSuggestion?.id, "wo1");
});

test("inferDocumentTags suggests maintenance, invoice, and vendor tags for work order files", () => {
  const tags = inferDocumentTags({
    document: { name: "Rapid-Rooter-Invoice.pdf", type: "Invoice", tags: [] },
    workOrder: { id: "wo1", title: "Kitchen sink leak", description: "Repair under sink", priority: "High", unit: "102", propertyId: "p1" },
    vendor: { name: "Rapid Rooter Plumbing" },
  });

  assert.ok(tags.includes("invoice"));
  assert.ok(tags.includes("maintenance"));
  assert.ok(tags.includes("work order"));
  assert.ok(tags.includes("high"));
  assert.ok(tags.includes("rapid rooter plumbing"));
  assert.ok(tags.includes("vendor"));
  assert.ok(tags.includes("unit-102"));
});

test("inferDocumentExpenseSuggestion extracts invoice draft details from OCR text", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "scan001.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      extractedText: "Rapid Rooter Plumbing Invoice # RR-2048\nInvoice Date: 03/14/2026\nService at 101 Example Ave Unit 102\nKitchen sink leak repair\nTotal Due $460.00",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
    candidateUnits: [{ propertyId: "p1", name: "102" }],
    candidateVendors: [
      { id: "v1", name: "Rapid Rooter Plumbing", defaultCategory: "Repairs" },
      { id: "v2", name: "Blue Sky Electric", defaultCategory: "Repairs" },
    ],
  });

  assert.equal(suggestion?.vendor, "Rapid Rooter Plumbing");
  assert.equal(suggestion?.category, "Repairs");
  assert.equal(suggestion?.amount, 460);
  assert.equal(suggestion?.date, "2026-03-14");
  assert.equal(suggestion?.invoiceRef, "RR-2048");
  assert.equal(suggestion?.propertyId, "p1");
  assert.equal(suggestion?.unit, "102");
  assert.equal(suggestion?.confidence, "high");
  assert.ok(suggestion?.reasons?.some((reason) => reason.includes("Vendor matched")));
  assert.ok(suggestion?.reasons?.some((reason) => reason.includes("amount")));
});

test("inferDocumentExpenseSuggestion matches saved vendor aliases", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "internet-bill.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "Charter Communications",
        "Statement Date 06/17/2026",
        "Service Address 614 S Sample Ave",
        "Service from Jun 17 - Jul 16",
        "Amount Due $40.00",
      ].join("\n"),
    },
    property: { id: "p1", name: "Sample Duplex", address: "614-616 S Sample Ave" },
    candidateUnits: [{ propertyId: "p1", name: "614" }, { propertyId: "p1", name: "616" }],
    candidateVendors: [
      { id: "v1", name: "Spectrum", aliases: ["Charter Communications", "Spectrum Internet"], defaultCategory: "Utilities" },
    ],
  });

  assert.equal(suggestion?.vendor, "Spectrum");
  assert.equal(suggestion?.vendorId, "v1");
  assert.equal(suggestion?.category, "Utilities");
  assert.equal(suggestion?.servicePeriodStart, "2026-06-17");
  assert.equal(suggestion?.servicePeriodEnd, "2026-07-16");
});

test("inferDocumentExpenseSuggestion carries utility billing periods into the draft", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "example-gas.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      extractedText: "Example Gas Utility bill date 03/13/2026. Bill Period: 02/13/2026 to 03/12/2026. Service address 102 Example Ave. Amount Due $97.59",
    },
    property: { id: "p1", name: "Example Duplex", address: "102 Example Ave" },
    candidateUnits: [{ propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example Gas Utility", defaultCategory: "Utilities" }],
  });

  assert.equal(suggestion?.servicePeriodStart, "2026-02-13");
  assert.equal(suggestion?.servicePeriodEnd, "2026-03-12");
});

test("inferDocumentExpenseSuggestion derives utility service periods from meter read dates", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "mu-utilities.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "101",
      extractedText: [
        "Example City Utilities",
        "101 Example Ave",
        "Billing Date: 03/31/2026",
        "Water service",
        "Previous Read 02/15/2026 32088",
        "Current Read 03/15/2026 32356",
        "Amount Due $83.55",
        "Charge 7.76 18.90 4.87 83.55",
      ].join("\n"),
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  assert.equal(suggestion?.servicePeriodStart, "2026-02-15");
  assert.equal(suggestion?.servicePeriodEnd, "2026-03-15");
});

test("inferDocumentExpenseSuggestion does not use next meter read date as transaction date", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "example-energy.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "101",
      extractedText: [
        "Example Energy",
        "101 Example Ave",
        "Next Meter Read Date: 06/12/2026",
        "Billing Date: 05/14/2026",
        "Previous Read 04/14/2026 32088",
        "Current Read 05/13/2026 32356",
        "Amount Due $83.55",
      ].join("\n"),
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example Energy", defaultCategory: "Utilities" }],
  });

  assert.equal(suggestion?.date, "2026-05-14");
  assert.equal(suggestion?.servicePeriodStart, "2026-04-14");
  assert.equal(suggestion?.servicePeriodEnd, "2026-05-13");
});

test("inferDocumentExpenseSuggestion prefers OCR unit matches over a shared draft default", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "example-gas.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: "Example Gas Utility bill dated 03/13/2026 for service address 102 Example Ave. Unit Shared. Amount Due $97.59",
    },
    property: { id: "p1", name: "Example Duplex", address: "Example Duplex" },
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example Gas Utility", defaultCategory: "Utilities" }],
  });

  assert.equal(suggestion?.unit, "102");
  assert.equal(suggestion?.amount, 97.59);
});

test("inferDocumentExpenseSuggestion uses linked work order context when OCR is sparse", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "receipt.jpg",
      type: "Receipt",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: "Receipt\nAmount Due $125.50",
    },
    workOrder: {
      id: "wo1",
      title: "Replace hallway light",
      description: "Install new fixture",
      priority: "Medium",
      unit: "Shared",
      propertyId: "p1",
      reportedOn: "2026-03-10",
      completedAt: "2026-03-12",
    },
    vendor: { id: "v1", name: "Blue Sky Electric", defaultCategory: "Repairs" },
  });

  assert.equal(suggestion?.vendor, "Blue Sky Electric");
  assert.equal(suggestion?.category, "Repairs");
  assert.equal(suggestion?.amount, 125.5);
  assert.equal(suggestion?.date, "2026-03-12");
  assert.equal(suggestion?.description, "Work order: Replace hallway light");
});

test("inferDocumentExpenseSuggestion extracts receipt total from card payment lines", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "fleet-farm-receipt.jpg",
      type: "Receipt",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "Fleet Farm",
        "Store 511-078-0336",
        "06/15/2026 20:52",
        "Drill bit 16.49",
        "Fasteners 20.75",
        "Tax 2.76",
        "VISA SALE 40.00",
        "Approval 883021",
      ].join("\n"),
    },
    property: { id: "p1", name: "Sample Duplex", address: "614 S Sample Ave" },
    candidateVendors: [{ id: "v1", name: "Fleet Farm", defaultCategory: "Supplies" }],
  });

  assert.equal(suggestion?.vendor, "Fleet Farm");
  assert.equal(suggestion?.amount, 40);
  assert.equal(suggestion?.date, "2026-06-15");
  assert.equal(suggestion?.category, "Supplies");
});

test("inferDocumentExpenseSuggestion handles compact receipt vendor OCR", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "receipt-photo.jpg",
      type: "Receipt",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "FleetFarm",
        "Store 511-078-0336",
        "Purchase Date: 06/15/2026",
        "Materials 37.24",
        "Tax 2.76",
        "VISA SALE 40.00",
      ].join("\n"),
    },
    property: { id: "p1", name: "Sample Duplex", address: "614 S Sample Ave" },
    candidateVendors: [{ id: "v1", name: "Fleet Farm", defaultCategory: "Supplies" }],
  });

  assert.equal(suggestion?.vendor, "Fleet Farm");
  assert.equal(suggestion?.vendorId, "v1");
  assert.equal(suggestion?.amount, 40);
  assert.equal(suggestion?.date, "2026-06-15");
});

test("inferDocumentExpenseSuggestion can use a clean OCR header as vendor fallback", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "unknown-store-receipt.jpg",
      type: "Receipt",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "Northside Hardware",
        "Receipt Date: 06/15/2026",
        "Paint supplies 31.50",
        "Tax 1.89",
        "Grand Total 33.39",
      ].join("\n"),
    },
    property: { id: "p1", name: "Sample Duplex", address: "614 S Sample Ave" },
  });

  assert.equal(suggestion?.vendor, "Northside Hardware");
  assert.equal(suggestion?.amount, 33.39);
  assert.equal(suggestion?.date, "2026-06-15");
  assert.equal(suggestion?.category, "Supplies");
});

test("inferDocumentExpenseSuggestion skips lease summary packets with rent and deposit amounts", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "seller-lease-packet.pdf",
      type: "Lease summary",
      propertyId: "p1",
      unit: "Shared",
      tags: [],
      extractedText: "Seller lease packet summary. Unit 102 rent $1,400. Security deposit $700. Pet fee $200. Cleaning fee $200.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });

  assert.equal(suggestion, null);
});

test("inferDocumentExpenseSuggestion skips loan servicing summaries", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "loan-servicing-summary.txt",
      type: "Servicing summary",
      propertyId: "p1",
      unit: "Shared",
      tags: [],
      extractedText: "Loan servicing summary. PMI premium $68.37. Hazard insurance premium $1,226.00 due 12/30/2026. Town tax $3,435.72 due 12/1/2026.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });

  assert.equal(suggestion, null);
});

test("inferDocumentExpenseSuggestion skips personal property schedules", () => {
  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "personal-property.pdf",
      type: "Personal property schedule",
      propertyId: "p1",
      unit: "Shared",
      tags: [],
      extractedText: "Personal property schedule from closing. Unit 101 furnishings $4,685. Unit 102 furnishings $5,310. Total $9,995.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });

  assert.equal(suggestion, null);
});

test("inferDocumentExtractedFields captures structured invoice details and vendor contact info", () => {
  const fields = inferDocumentExtractedFields({
    document: {
      name: "scan001.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      extractedText: [
        "Rapid Rooter Plumbing",
        "Phone: (715) 444-2223",
        "billing@rapidrooter.com",
        "Invoice # RR-2048",
        "Invoice Date: 03/14/2026",
        "Service Date: 03/13/2026",
        "Due Date: 03/28/2026",
        "101 Example Ave Unit 102",
        "Kitchen sink leak repair",
        "Subtotal $425.00",
        "Tax $35.00",
        "Total Due $460.00",
      ].join("\n"),
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
    candidateUnits: [{ propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Rapid Rooter Plumbing", defaultCategory: "Repairs", phone: "715-444-2223", email: "billing@rapidrooter.com" }],
  });

  assert.equal(fields?.vendorName, "Rapid Rooter Plumbing");
  assert.equal(fields?.vendorPhone, "715-444-2223");
  assert.equal(fields?.vendorEmail, "billing@rapidrooter.com");
  assert.equal(fields?.invoiceRef, "RR-2048");
  assert.equal(fields?.invoiceDate, "2026-03-14");
  assert.equal(fields?.serviceDate, "2026-03-13");
  assert.equal(fields?.dueDate, "2026-03-28");
  assert.equal(fields?.propertyId, "p1");
  assert.equal(fields?.propertyAddress, "101 Example Ave");
  assert.equal(fields?.unit, "102");
  assert.equal(fields?.subtotal, 425);
  assert.equal(fields?.taxAmount, 35);
  assert.equal(fields?.totalAmount, 460);
  assert.equal(fields?.serviceSummary, "Kitchen sink leak repair");
  assert.equal(fields?.confidence, "high");
});

test("inferDocumentExtractedFields prefers OCR unit matches over a shared document default", () => {
  const fields = inferDocumentExtractedFields({
    document: {
      name: "example-gas.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "Example Gas Utility",
        "Invoice 2026-03-13",
        "Service address 102 Example Ave",
        "Unit Shared",
        "Amount Due $97.59",
      ].join("\n"),
    },
    property: { id: "p1", name: "Example Duplex", address: "Example Duplex" },
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example Gas Utility", defaultCategory: "Utilities" }],
  });

  assert.equal(fields?.unit, "102");
  assert.equal(fields?.totalAmount, 97.59);
});

test("inferDocumentExtractedFields falls back to contextual vendor contact details", () => {
  const fields = inferDocumentExtractedFields({
    document: {
      name: "receipt.jpg",
      type: "Receipt",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: "Receipt\nDate: 03/12/2026\nAmount Due $125.50",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
    vendor: { id: "v1", name: "Blue Sky Electric", phone: "715-333-1111", email: "office@blueskyelectric.com", defaultCategory: "Repairs" },
  });

  assert.equal(fields?.vendorName, "Blue Sky Electric");
  assert.equal(fields?.vendorPhone, "715-333-1111");
  assert.equal(fields?.vendorEmail, "office@blueskyelectric.com");
  assert.equal(fields?.totalAmount, 125.5);
  assert.equal(fields?.invoiceDate, "2026-03-12");
});

test("inferDocumentUtilitySections detects multi-address utility statements and drafts the in-portfolio section", () => {
  const text = [
    "BILLING STATEMENT Example City Utilities",
    "Account # ACCT-TEST-001",
    "Billing Date: 02/28/2026",
    "Bill Period: 01/29/2026 to 02/26/2026",
    "101-102 Example Ave Sampleville WI 53000",
    "Amount Due $194.09",
    "Account # ACCT-TEST-003",
    "Billing Date: 02/28/2026",
    "Bill Period: 01/29/2026 to 02/26/2026",
    "999 EXAMPLE SERVICE RD SAMPLEVILLE WI 53000",
    "Amount Due $325.30",
  ].join("\n");

  const sections = inferDocumentUtilitySections({
    document: {
      name: "mu utilities 022826 billing.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [
      { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    ],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  assert.equal(sections.length, 2);
  assert.equal(sections[0]?.propertyId, "p1");
  assert.equal(sections[0]?.unit, "Shared");
  assert.equal(sections[1]?.external, true);

  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "mu utilities 022826 billing.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [
      { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    ],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  assert.equal(suggestion?.propertyId, "p1");
  assert.equal(suggestion?.unit, "Shared");
  assert.equal(suggestion?.amount, 194.09);
  assert.equal(suggestion?.servicePeriodStart, "2026-01-29");
  assert.equal(suggestion?.servicePeriodEnd, "2026-02-26");
});

test("inferDocumentExpenseSuggestion suppresses utility drafts when multiple in-portfolio sections exist", () => {
  const text = [
    "BILLING STATEMENT Example City Utilities",
    "Account # ACCT-TEST-001",
    "Billing Date: 02/28/2026",
    "Bill Period: 01/29/2026 to 02/26/2026",
    "101 Example Ave Sampleville WI 53000",
    "Amount Due $94.09",
    "Account # ACCT-TEST-002",
    "Billing Date: 02/28/2026",
    "Bill Period: 01/29/2026 to 02/26/2026",
    "102 Example Ave Sampleville WI 53000",
    "Amount Due $100.00",
  ].join("\n");

  const suggestion = inferDocumentExpenseSuggestion({
    document: {
      name: "multi unit utilities 022826 billing.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [
      { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    ],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  assert.equal(suggestion, null);
});

test("inferDocumentUtilitySections extracts Spectrum-style spaced PDF labels", () => {
  const text = [
    "4145 S SAMPLE REMIT RD EXAMPLE FL 33578",
    "Please send payment to:",
    "S P E C T R U M",
    "PO BOX 00000",
    "Example IL 60000",
    "Sample Owner",
    "100 EXAMPLE ST",
    "SAMPLEVILLE WI 53000",
    "A m o u n t D u e $40",
    "D u e b y J u n 04",
    "A c c o u n t N u m b e r 8285 11 078 0000000",
    "A C C O U N T N U M B E R S T A T E M E N T D A T E S E R V I C E A D D R E S S",
    "8285 11 078 0000000 M a y 17, 2026 100 E X A M P L E S T",
    "S A M P L E V I L L E , W I 53000",
    "A m o u n t D u e D u e b y",
    "$40 J u n 04",
    "H o w I t A d d s U p S e r v i c e f r o m M ay 17 - J u n 16",
    "P r e v i o u s B al an c e $40",
    "C r e d i t C ar d P ay m e n t 05/02 -$40",
    "R e m ai n i n g B al an c e $0",
    "S p e c t r u m I n t e r n e t P r e m i e r $85",
    "Pr o m o t i o n al D i s c o u n t -$55",
    "A d v an c e d W i F i $10",
    "S p e c t r u m I n t e r n e t T o t al $40",
  ].join("\n");

  const args = {
    document: {
      name: "statement_05-16-2026.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Sample Duplex", address: "100 Example St" },
    candidateProperties: [
      { id: "p1", name: "Sample Duplex", address: "100 Example St" },
    ],
    candidateUnits: [{ propertyId: "p1", name: "Unit A" }, { propertyId: "p1", name: "Unit B" }],
    candidateVendors: [{ id: "v1", name: "Spectrum", defaultCategory: "Utilities" }],
  };

  const sections = inferDocumentUtilitySections(args);
  const internalSection = sections.find((section) => !section.external);
  assert.equal(internalSection?.propertyId, "p1");
  assert.equal(internalSection?.amount, 40);
  assert.equal(internalSection?.servicePeriodStart, "2026-05-17");
  assert.equal(internalSection?.servicePeriodEnd, "2026-06-16");

  const suggestion = inferDocumentExpenseSuggestion(args);
  assert.equal(suggestion?.propertyId, "p1");
  assert.equal(suggestion?.vendor, "Spectrum");
  assert.equal(suggestion?.amount, 40);
  assert.equal(suggestion?.servicePeriodStart, "2026-05-17");
  assert.equal(suggestion?.servicePeriodEnd, "2026-06-16");
});

test("inferDocumentExpenseSuggestion does not prefer city plus generic utility vendor over Spectrum", () => {
  const text = [
    "Spectrum Hi, Sample Owner!",
    "Amount Due $40",
    "Statement Date Jun 17, 2026 Due by Jul 04",
    "Service Address 614 S Sample Ave Sampleville, WI 53000",
    "How It Adds Up",
    "Service from Jun 17 - Jul 16",
    "Spectrum Internet Premier $85",
    "Promotional Discount -$55",
    "Spectrum Internet Total $40",
  ].join("\n");

  const args = {
    document: {
      name: "Internet June 17, 2026.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "S Sample Ave Duplex", address: "614-616 S Sample Ave" },
    candidateProperties: [
      { id: "p1", name: "S Sample Ave Duplex", address: "614-616 S Sample Ave" },
    ],
    candidateUnits: [{ propertyId: "p1", name: "614" }, { propertyId: "p1", name: "616" }],
    candidateVendors: [
      { id: "v-sampleville", name: "Sampleville Utilities", defaultCategory: "Utilities" },
      { id: "v-spectrum", name: "Spectrum", defaultCategory: "Utilities" },
    ],
  };

  const suggestion = inferDocumentExpenseSuggestion(args);
  assert.equal(suggestion?.vendor, "Spectrum");
  assert.equal(suggestion?.vendorId, "v-spectrum");
  assert.equal(suggestion?.amount, 40);
  assert.equal(suggestion?.servicePeriodStart, "2026-06-17");
  assert.equal(suggestion?.servicePeriodEnd, "2026-07-16");

  const tags = inferDocumentTags(args);
  assert.ok(tags.includes("spectrum"));
  assert.ok(!tags.includes("sampleville utilities"));
});

test("inferDocumentUtilitySections matches a ranged property address to the in-portfolio unit section", () => {
  const text = [
    "Example Gas Utility",
    "Bill Date 03/13/2026",
    "Bill Period: 02/13/2026 to 03/12/2026",
    "2026 ALEX EXAMPLE 102 EXAMPLE AVE SAMPLEVILLE WI 53000",
    "Amount Due $97.59",
    "Account # ACCT-TEST-002",
    "999 EXAMPLE SERVICE RD SAMPLEVILLE WI 53000",
    "Amount Due $325.30",
  ].join("\n");

  const sections = inferDocumentUtilitySections({
    document: {
      name: "example-gas-bill.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example Gas Utility", defaultCategory: "Utilities" }],
  });

  assert.equal(sections.length, 2);
  assert.equal(sections[0]?.propertyId, "p1");
  assert.equal(sections[0]?.external, false);
  assert.equal(sections[0]?.unit, "102");
  assert.equal(sections[1]?.external, true);
});

test("inferDocumentUtilitySections drops low-signal shadow addresses from utility OCR text", () => {
  const text = [
    "Example City Utilities",
    "Billing Date: 03/31/2026",
    "Account # ACCT-TEST-004",
    "101 EXAMPLE AVE SAMPLEVILLE WI 53000",
    "Amount Due $47.15",
    "102 EXAMPLE AVE",
  ].join("\n");

  const sections = inferDocumentUtilitySections({
    document: {
      name: "mu utilities 03312026.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  assert.equal(sections.length, 1);
  assert.equal(sections[0]?.address, "101 EXAMPLE AVE");
});

test("inferDocumentUtilitySections ignores utility office remittance addresses and preserves explicit unit matches", () => {
  const text = [
    "BILLING STATEMENT Example City Utilities",
    "ALEX EXAMPLE 101 EXAMPLE AVE SAMPLEVILLE, WI 53000",
    "Amount Due $47.15",
    "Page 1 of 3 Account #: ACCT-TEST-001 Billing Date: 3/31/2026",
    "Example City Utilities 2000 S Central Ave Sampleville, WI 53000 833-2504481 for PAYMENTS 715-387-1195 for QUESTIONS",
    "Keep this top portion for your records.",
    "ALEX EXAMPLE 101 EXAMPLE AVE SAMPLEVILLE, WI 53000 Current Read Previous Read Multiplier Days / Usage",
    "Page 2 of 3 Account ACCT-TEST-001 Billing Date: 313112026 Notes: Service Meter / Rate WATER Pub Fire Protection Res City Charges Sewer Fixed Charge Sewer Volume Charge 114.250 UNIT @ .0426",
    "Total For: 101 EXAMPLE AVE",
    "ELECTRIC Meter Customer Charge Residential Kwh 334 KWH @ .0907 Power Cost Adjustment 334 @ -.0087",
    "WATER Meter Customer Charge 5/8\" Volume Charge-Cu.Ft. 164.480 UNIT @ .0524",
    "03/15/2026 4.87 03/15/2026 42393 30.29 -2.91 03/15/2026 3255197 8.62",
    "02/15/2026 42059 02/15/2026 3238749",
    "Charge 7.76 18.90 4.87 83.55 13.00 30.29 -2.91 1.07 10.00 8.62 7.76",
    "Page 3 of 3 Account ACCT-TEST-001 Billing Date: 313112026",
    "Total For: 102 EXAMPLE AVE",
    "ALEX EXAMPLE 101 EXAMPLE AVE SAMPLEVILLE, WI 53000",
    "Charge 18.90 7.01 93.74",
  ].join("\n");

  const sections = inferDocumentUtilitySections({
    document: {
      name: "mu utilities 03312026.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: text,
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  assert.deepEqual(sections.map((section) => section.address), ["101 EXAMPLE AVE", "102 EXAMPLE AVE"]);
  assert.ok(sections.every((section) => section.propertyId === "p1"));
  assert.equal(sections[0]?.unit, "101");
  assert.equal(sections[1]?.unit, "102");
  assert.equal(sections[1]?.amount, 93.74);
});

test("inferDocumentLinkSuggestions ranks the exact utility transaction above stale matches", () => {
  const suggestions = inferDocumentLinkSuggestions({
    document: {
      name: "example-gas-bill.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "Example Gas Utility",
        "Invoice 5852386623",
        "Bill Date 03/13/2026",
        "Bill Period: 02/13/2026 to 03/12/2026",
        "102 EXAMPLE AVE SAMPLEVILLE WI 53000",
        "Amount Due $97.59",
      ].join("\n"),
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateTransactions: [
      {
        id: "tx-stale",
        date: "2026-02-06",
        vendor: "Example Gas Utility",
        category: "Utilities",
        description: "Example Gas Utility utilities",
        unit: "102",
        propertyId: "p1",
        type: "Expense",
        amount: 91.41,
        invoiceRef: "OLD-REF",
      },
      {
        id: "tx-rent",
        date: "2026-01-29",
        vendor: "Taylor Morgan",
        category: "Rent",
        description: "February rent",
        unit: "102",
        propertyId: "p1",
        type: "Income",
        amount: 900,
        invoiceRef: "",
      },
      {
        id: "tx-exact",
        date: "2026-03-13",
        vendor: "Example Gas Utility",
        category: "Utilities",
        description: "Gas",
        unit: "102",
        propertyId: "p1",
        type: "Expense",
        amount: 97.59,
        invoiceRef: "5852386623",
      },
    ],
    candidateVendors: [{ id: "v1", name: "Example Gas Utility", defaultCategory: "Utilities" }],
  });

  const transactionSuggestions = suggestions.filter((suggestion) => suggestion.kind === "transaction");
  assert.equal(transactionSuggestions[0]?.id, "tx-exact");
  assert.equal(transactionSuggestions[0]?.confidence, "high");
});

test("inferDocumentLinkSuggestions matches receipt transactions posted near the OCR date", () => {
  const suggestions = inferDocumentLinkSuggestions({
    document: {
      name: "fleet-farm-receipt.jpg",
      type: "Receipt",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "FleetFarm",
        "Purchase Date: 06/15/2026",
        "Materials 37.24",
        "Tax 2.76",
        "VISA SALE 40.00",
      ].join("\n"),
    },
    property: { id: "p1", name: "Sample Duplex", address: "614 S Sample Ave" },
    candidateProperties: [{ id: "p1", name: "Sample Duplex", address: "614 S Sample Ave" }],
    candidateTransactions: [
      {
        id: "tx-old",
        date: "2026-05-15",
        vendor: "Fleet Farm",
        category: "Supplies",
        description: "Supplies",
        unit: "Shared",
        propertyId: "p1",
        type: "Expense",
        amount: 40,
        invoiceRef: "",
      },
      {
        id: "tx-posted",
        date: "2026-06-17",
        vendor: "Fleet Farm",
        category: "Supplies",
        description: "Supplies",
        unit: "Shared",
        propertyId: "p1",
        type: "Expense",
        amount: 40,
        invoiceRef: "",
      },
    ],
    candidateVendors: [{ id: "v1", name: "Fleet Farm", defaultCategory: "Supplies" }],
  });

  const transactionSuggestions = suggestions.filter((suggestion) => suggestion.kind === "transaction");
  assert.equal(transactionSuggestions[0]?.id, "tx-posted");
  assert.equal(transactionSuggestions[0]?.confidence, "high");
});

test("inferDocumentLinkSuggestions uses the matched in-portfolio utility section to beat noisy statement history", () => {
  const suggestions = inferDocumentLinkSuggestions({
    document: {
      name: "mu utilities 03312026.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: [
        "BILLING STATEMENT Example City Utilities",
        "Account # ACCT-TEST-001",
        "Billing Date: 03/16/2026",
        "999 EXAMPLE SERVICE RD SAMPLEVILLE WI 53000",
        "Amount Due $194.09",
        "Account # ACCT-TEST-004",
        "101 EXAMPLE AVE SAMPLEVILLE WI 53000",
        "Customer Charge 47.15",
      ].join("\n"),
    },
    property: { id: "p1", name: "Example Duplex", address: "101-102 Example Ave" },
    candidateProperties: [{ id: "p1", name: "Example Duplex", address: "101-102 Example Ave" }],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
    candidateTransactions: [
      {
        id: "tx-history",
        date: "2026-03-16",
        vendor: "Example City Utilities",
        category: "Utilities",
        description: "Example City Utilities",
        unit: "Shared",
        propertyId: "p2",
        type: "Expense",
        amount: 194.09,
        invoiceRef: "ACCT-TEST-001",
      },
      {
        id: "tx-current",
        date: "2026-03-31",
        vendor: "Example City Utilities",
        category: "Utilities",
        description: "Example City Utilities",
        unit: "101",
        propertyId: "p1",
        type: "Expense",
        amount: 47.15,
        invoiceRef: "ACCT-TEST-004",
      },
    ],
    candidateVendors: [{ id: "v1", name: "Example City Utilities", defaultCategory: "Utilities" }],
  });

  const transactionSuggestions = suggestions.filter((suggestion) => suggestion.kind === "transaction");
  assert.equal(transactionSuggestions[0]?.id, "tx-current");
  assert.match(transactionSuggestions[0]?.label || "", /\| Unit 101$/);
});

test("inferDocumentWorkOrderSuggestion builds a maintenance draft from OCR text", () => {
  const suggestion = inferDocumentWorkOrderSuggestion({
    document: {
      name: "repair-estimate.pdf",
      type: "Estimate",
      propertyId: "p1",
      tags: [],
      extractedText: "Rapid Rooter Plumbing estimate\n03/14/2026\n101 Example Ave Unit 102\nKitchen sink leak repair\nEstimate total $460.00",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
    candidateVendors: [{ id: "v1", name: "Rapid Rooter Plumbing", defaultCategory: "Repairs" }],
  });

  assert.equal(suggestion?.title, "Kitchen sink leak repair");
  assert.equal(suggestion?.priority, "High");
  assert.equal(suggestion?.vendor, "Rapid Rooter Plumbing");
  assert.equal(suggestion?.vendorId, "v1");
  assert.equal(suggestion?.estimatedCost, 460);
  assert.equal(suggestion?.reportedOn, "2026-03-14");
  assert.equal(suggestion?.propertyId, "p1");
  assert.equal(suggestion?.unit, "102");
  assert.equal(suggestion?.confidence, "high");
});

test("inferDocumentWorkOrderSuggestion skips non-maintenance document text", () => {
  const suggestion = inferDocumentWorkOrderSuggestion({
    document: {
      name: "lease-renewal.pdf",
      type: "Lease PDF",
      propertyId: "p1",
      tags: [],
      extractedText: "Lease renewal for Jordan Lee at 101 Example Ave unit 102.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });

  assert.equal(suggestion, null);
});

test("inferDocumentWorkOrderSuggestion skips lease summaries and servicing summaries", () => {
  const leaseSuggestion = inferDocumentWorkOrderSuggestion({
    document: {
      name: "seller-lease-packet.pdf",
      type: "Lease summary",
      propertyId: "p1",
      unit: "Shared",
      tags: [],
      extractedText: "Seller lease packet summary. Unit 102: Taylor Morgan, monthly rent $1,400, $700 security deposit.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });
  const servicingSuggestion = inferDocumentWorkOrderSuggestion({
    document: {
      name: "loan-servicing-summary.txt",
      type: "Servicing summary",
      propertyId: "p1",
      unit: "Shared",
      tags: [],
      extractedText: "Loan servicing summary. PMI premium $68.37 and hazard insurance premium $1,226.00 due later this year.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });

  assert.equal(leaseSuggestion, null);
  assert.equal(servicingSuggestion, null);
});

test("inferDocumentWorkOrderSuggestion skips personal property schedules", () => {
  const suggestion = inferDocumentWorkOrderSuggestion({
    document: {
      name: "personal-property.pdf",
      type: "Personal property schedule",
      propertyId: "p1",
      unit: "Shared",
      tags: [],
      extractedText: "Personal property schedule from closing. Unit 101 furnishings $4,685. Unit 102 furnishings $5,310. Combined total $9,995.",
    },
    property: { id: "p1", name: "Oak Duplex", address: "101 Example Ave" },
  });

  assert.equal(suggestion, null);
});

test("OCR regression fixture prefers a Spectrum header and keeps a clean billing period", () => {
  const fixture = DOCUMENT_OCR_FIXTURES.spectrumInternetStatement;
  const args = {
    document: {
      name: fixture.name,
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: fixture.text,
    },
    property: { id: "p1", name: "S Sample Ave Duplex", address: "614-616 S Sample Ave" },
    transaction: { id: "t1", propertyId: "p1", unit: "616", vendor: "Sampleville Utilities", date: "2026-06-17", amount: 40, type: "Expense", category: "Utilities", description: "Internet" },
  };

  const fields = inferDocumentExtractedFields(args);
  const suggestion = inferDocumentExpenseSuggestion(args);

  assert.equal(fields?.vendorName, "Spectrum");
  assert.equal(fields?.servicePeriodStart, "2026-06-17");
  assert.equal(fields?.servicePeriodEnd, "2026-07-16");
  assert.ok(!fields?.serviceSummary?.toLowerCase().includes("billing period"));
  assert.equal(suggestion?.vendor, "Spectrum");
});

test("manual shared document scope overrides OCR and linked transaction unit context", () => {
  const args = {
    document: {
      name: "internet.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      unitScopeOverride: true,
      extractedText: "Spectrum\nStatement Date Jun 17, 2026\nService Address 614 S Sample Ave\nAmount Due $40",
    },
    property: { id: "p1", name: "S Sample Ave Duplex", address: "614-616 S Sample Ave" },
    transaction: { id: "t1", propertyId: "p1", unit: "616", vendor: "Spectrum", date: "2026-06-17", amount: 40, type: "Expense", category: "Utilities", description: "Internet" },
  };

  const fields = inferDocumentExtractedFields(args);
  const suggestion = inferDocumentExpenseSuggestion(args);

  assert.equal(fields?.unit, "Shared");
  assert.ok(fields?.reasons?.includes("Unit scope was manually set as Shared."));
  assert.equal(suggestion?.unit, "Shared");
  assert.equal(inferDocumentUtilitySections(args).filter((section) => !section.external)[0]?.unit, "Shared");
});

test("confirmed OCR field overrides take precedence in extracted fields and expense drafts", () => {
  const args = {
    document: {
      name: "internet.pdf",
      type: "Scanned PDF",
      tags: [],
      propertyId: "p1",
      unit: "Shared",
      extractedText: "Sampleville Utilities\nStatement Date Jun 17, 2026\nBilling Period Jun 17 - Jul 16\nAmount Due $40",
      ocrFieldOverrides: {
        vendorName: "Spectrum",
        totalAmount: 42.5,
        servicePeriodStart: "2026-06-18",
        servicePeriodEnd: "2026-07-17",
      },
    },
    property: { id: "p1", name: "S Sample Ave Duplex", address: "614-616 S Sample Ave" },
  };

  const fields = inferDocumentExtractedFields(args);
  const suggestion = inferDocumentExpenseSuggestion(args);

  assert.equal(fields?.vendorName, "Spectrum");
  assert.equal(fields?.totalAmount, 42.5);
  assert.equal(fields?.servicePeriodStart, "2026-06-18");
  assert.equal(fields?.servicePeriodEnd, "2026-07-17");
  assert.ok(fields?.reasons?.includes("Vendor was corrected as Spectrum."));
  assert.equal(suggestion?.vendor, "Spectrum");
  assert.equal(suggestion?.amount, 42.5);
  assert.equal(suggestion?.servicePeriodStart, "2026-06-18");
  assert.equal(suggestion?.servicePeriodEnd, "2026-07-17");
});


test("retail screenshots become expense drafts without a receipt filename or dollar symbol", () => {
  const document = { name: "image.png", type: "Scanned Image", propertyId: "p1", unit: "Shared", extractedText: "Sample Market\nSUBTOTAL 20.00\nTAX 1.00\nTOTAL 21.00\nVISA CREDIT TEND 21.00\nVISA **** 1234\n# ITEMS SOLD 12\n08/11/26" };
  const suggestion = inferDocumentExpenseSuggestion({ document });
  assert.equal(suggestion?.vendor, "Sample Market");
  assert.equal(suggestion?.unit, "Shared");
  assert.equal(suggestion?.amount, 21);
  assert.equal(suggestion?.date, "2026-08-11");
});

test("missing receipt amounts are not replaced by card digits or dates", () => {
  const fields = inferDocumentExtractedFields({ document: { name: "receipt.png", type: "Receipt", extractedText: "Sample Market\nVISA * 7 679\n08/11/26\n12 : 04 : 41" } });
  assert.equal(fields?.totalAmount, undefined);
});


test("internet billing evidence outranks insurance language in service terms", () => {
  const suggestion = inferDocumentExpenseSuggestion({document:{name:"bill.pdf",type:"Scanned PDF",propertyId:"p1",extractedText:"ACCOUNT NUMBER STATEMENT DATE\nSpectrum 12345 Apr 17, 2026\nSAMPLEVILLE, WI 53000\nSpectrum Internet Total $40.00\nService from Apr 17 - May 16\nService terms: insurance coverage policy"}});
  assert.equal(suggestion?.vendor,"Spectrum");
  assert.equal(suggestion?.category,"Utilities");
  assert.equal(suggestion?.amount,40);
});

test("receipt purchase timestamp outranks its earlier return deadline", () => {
  const fields = inferDocumentExtractedFields({document:{name:"Market Receipt.pdf",type:"Scanned PDF",extractedText:"SAMPLEVILLE\n10 SAMPLE ST\nSAMPLEVILLE, WI 53000\nNot valid for rebate submissions\nAllowable returns after\n11/09/26\nTotal $118.21\nPayment Method(s) Used:\nVisa - 1234 $118.21\n71178 04 1059 08/11/26 12:32 PM 3147"}});
  assert.equal(fields?.invoiceDate,"2026-08-11");
  assert.equal(fields?.vendorName,"Market");
  assert.ok(fields?.sources.includes("name"));
});

test("utility issuer evidence outranks page and customer labels", () => {
  const fields = inferDocumentExtractedFields({document:{name:"bill.pdf",type:"Scanned PDF",extractedText:"Page 1 of 3\nCustomer Name SAMPLE PERSON\nSAMPLEVILLE, WI 53000\nAmount Due $30.00\nSample Energies\nPO Box 100"}});
  assert.equal(fields?.vendorName,"Sample Energies");
});


test("native combined utility subtotals exclude mailing headers and keep each service period", () => {
  const property = { id: "p1", name: "Duplex", address: "101-102 Sample Ave, Sampleville, WI 53000" };
  const sections = inferDocumentUtilitySections({
    document: { name: "combined.pdf", type: "Utility bill", propertyId: "p1", unit: "102", unitScopeOverride: true, extractedText: [
      "Example Utilities", "Customer 900 Other St", "Page 1 of 3", "Billing Date: 1/31/2026", "Account # 000000",
      "12/15/202501/15/2026 31 Days", "Electric 90.00", "Total For: 900 Other St 90.00",
      "12/30/202501/15/2026 16 Days", "Electric 20.00", "Customer 900 Other St", "Page 2 of 3",
      "Water 24.22", "Total For: 101 Sample Ave 44.22",
      "12/30/202501/15/2026 16 Days", "Electric 30.00", "Customer 900 Other St", "Page 3 of 3",
      "Water 25.44", "Total For: 102 Sample Ave 55.44",
    ].join("\n") }, property, candidateProperties: [property],
    candidateUnits: [{ propertyId: "p1", name: "101" }, { propertyId: "p1", name: "102" }],
  });
  assert.equal(sections.length, 3);
  assert.equal(sections.filter(s => s.external).length, 1);
  assert.deepEqual(sections.filter(s => !s.external).map(s => [s.unit, s.amount, s.date, s.servicePeriodStart, s.servicePeriodEnd]), [
    ["101", 44.22, "2026-01-31", "2025-12-30", "2026-01-15"], ["102", 55.44, "2026-01-31", "2025-12-30", "2026-01-15"],
  ]);
});

test("explicit utility unit totals outrank later line charges and retain the bill date", () => {
  const args = {document:{name:"utility.pdf",type:"Scanned PDF",propertyId:"p1",extractedText:"Sample Utilities\nBilling Date: 7/31/2026\nAccount # 000000\n101 Sample Ave\nAmount Due $70.00\nTotal For: 101 Sample Ave 30.00\nCustomer Charge 13.00\nWater 7.76\nTotal For: 102 Sample Ave 40.00"},property:{id:"p1",name:"Duplex",address:"101-102 Sample Ave"},candidateUnits:[{propertyId:"p1",name:"101"},{propertyId:"p1",name:"102"}]};
  const sections = inferDocumentUtilitySections(args).filter((section) => !section.external);
  assert.equal(sections.find((section) => section.unit === "101")?.amount,30);
  assert.equal(sections.find((section) => section.unit === "102")?.amount,40);
  assert.ok(sections.every((section) => section.date === "2026-07-31"));
});


test("utility payment coupons do not turn a mailing address into a second service unit", () => {
  const args = {document:{name:"gas.pdf",type:"Scanned PDF",propertyId:"p1",extractedText:"Sample Energies\nBill Date: 07/15/2026\nService Address 102 Sample Ave\nAmount Due $16.60\nGas Service Total $16.60\nPlease return this portion with your payment\nCUSTOMER PERSON\n101 Sample Ave\nAmount Due $16.60\nPayment date 08/06/2026"},property:{id:"p1",name:"Duplex",address:"101-102 Sample Ave"},candidateUnits:[{propertyId:"p1",name:"101"},{propertyId:"p1",name:"102"}]};
  const sections = inferDocumentUtilitySections(args).filter((section) => !section.external);
  assert.equal(sections.length,1);
  assert.equal(sections[0].unit,"102");
  assert.equal(sections[0].amount,16.6);
  assert.equal(sections[0].date,"2026-07-15");
  assert.ok(inferDocumentExpenseSuggestion(args));
});


test("unreadable receipts do not fabricate an expense from their filename", () => {
  assert.equal(inferDocumentExpenseSuggestion({document:{name:"unreadable-receipt.png",type:"Receipt",propertyId:"p1",extractedText:""}}),null);
});

test("order confirmations with fixture names are not service requests, even without the email footer", () => {
  for (const footer of ["", "Working hard to get your order ready. Unsubscribe from emails."]) {
    const document = { name: "Home Depot order confirmation", type: "Receipt", propertyId: "p",
      extractedText: "Order #WH49235872. Light fixture and electrical supplies. Total $189.00. " + footer, tags: [] };
    assert.equal(inferDocumentWorkOrderSuggestion({ document, transaction: { id: "tx", amount: 189, propertyId: "p" } as never }), null);
    assert.ok(inferDocumentWorkOrderSuggestion({ document: { ...document,
      extractedText: "Work order #32. Service call to repair plumbing leak. Labor charge $190." } }));
  }
});
