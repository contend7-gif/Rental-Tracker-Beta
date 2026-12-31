import { TimingReviewEditor } from "./ExpenseTimingFields.jsx";
import { expenseRecognition, ordinaryExpense, isCard } from "../../domain/expenseTiming.js";
import { paymentEvidence, transactionAllocation } from "./transactionPresentation.js";
import { useEffect, useState } from "react";
import { FileEmptyState, RecordDetailPanel, RecordFilePreview } from "../shared/RecordDetailPanel.jsx";
import { Archive, CalendarRange, CheckCircle2, FilePlus2, Hammer, Landmark, Trash2 } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { DialogLoadFallback } from "../shared/CommonDialogs.jsx";
import { readinessBadgeClass } from "../shared/auditBadges.js";
import {
  formatTransactionUnitLabel,
  formatRentReportingMonth,
  transactionCategoryStatusLabel,
  transactionReconciliationStatusLabel,
  transactionScheduleLabel,
  transactionSupportStatusLabel,
  transactionTaxStatusLabel,
} from "./transactionPresentation.js";

export function BankImportReviewDialog({
  applyBankImportVendorMemoryToDraft,
  bankImportReviewDrafts,
  bankImportReviewRows,
  buildBankImportReviewDraft,
  categories,
  currency,
  dialogContentLgClass,
  getBankImportRowVendorMemory,
  importReviewedBankRows,
  open,
  properties,
  setBankImportReviewOpen,
  typeOptions,
  units,
  updateBankImportReviewDraft,
}) {
  return (
    <Dialog open={open} onOpenChange={setBankImportReviewOpen}>
      <DialogContent className={dialogContentLgClass}>
        <DialogHeader>
          <DialogTitle>Review Unmatched Bank Rows</DialogTitle>
        </DialogHeader>
        <div className="mt-2 text-sm text-slate-600">
          Review each row before import. Type/category defaults are suggested and can be adjusted.
        </div>

        {bankImportReviewRows.length === 0 ? (
          <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">No unmatched rows remaining.</div>
        ) : (
          <div className="mt-3 space-y-2">
            {bankImportReviewRows.map((row) => {
              const draft = bankImportReviewDrafts[row.id] || buildBankImportReviewDraft(row);
              const categoryOptions = categories[draft.type] || [];
              const rowVendorMemory = getBankImportRowVendorMemory?.(row);
              const unitOptions = ["Shared", ...units.filter((unit) => unit.propertyId === draft.propertyId).map((unit) => unit.name)];
              return (
                <div key={`bank-review-${row.id}`} className="rounded border border-slate-200 bg-slate-50/60 p-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-500">{row.date} | Source line {row.sourceLine}</div>
                    <div className={`text-sm font-semibold ${row.amount < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {row.amount < 0 ? "-" : "+"}{currency(Math.abs(row.amount))}
                    </div>
                  </div>
                  <div className="mt-2 grid gap-2 md:grid-cols-4">
                    <div>
                      <Label className="text-xs text-slate-600">Type</Label>
                      <Select value={draft.type} onValueChange={(value) => updateBankImportReviewDraft(row.id, { type: value })}>
                        <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {typeOptions.map((value) => (
                            <SelectItem key={`bank-review-type-${row.id}-${value}`} value={value}>{value}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs text-slate-600">Category</Label>
                      <Select value={draft.category} onValueChange={(value) => updateBankImportReviewDraft(row.id, { category: value })}>
                        <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {categoryOptions.map((value) => (
                            <SelectItem key={`bank-review-category-${row.id}-${value}`} value={value}>{value}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs text-slate-600">Property</Label>
                      <Select value={draft.propertyId || "none"} onValueChange={(value) => updateBankImportReviewDraft(row.id, { propertyId: value === "none" ? "" : value, unit: "Shared" })}>
                        <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Select property</SelectItem>
                          {properties.map((property) => (
                            <SelectItem key={`bank-review-property-${row.id}-${property.id}`} value={property.id}>{property.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs text-slate-600">Unit</Label>
                      <Select value={draft.unit || "Shared"} onValueChange={(value) => updateBankImportReviewDraft(row.id, { unit: value })}>
                        <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {Array.from(new Set(unitOptions)).map((unitName) => (
                            <SelectItem key={`bank-review-unit-${row.id}-${unitName}`} value={unitName}>{unitName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="md:col-span-2">
                      <Label className="text-xs text-slate-600">Description</Label>
                      <Input className="mt-1" value={draft.description} onChange={(event) => updateBankImportReviewDraft(row.id, { description: event.target.value })} />
                    </div>
                  </div>
                  {draft.cashMovementRuleLabel && <p className="mt-2 text-xs text-indigo-800">Saved account route: {draft.cashMovementRuleLabel}. Review the type, account scope and amount before importing.</p>}
                  {rowVendorMemory ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-blue-100 bg-blue-50 px-2 py-1 text-xs text-blue-800">
                      <span>
                        Vendor memory: {rowVendorMemory.label} usually posts as {rowVendorMemory.category} for Unit {rowVendorMemory.unit || "Shared"}.
                      </span>
                      <Button size="sm" variant="secondary" onClick={() => applyBankImportVendorMemoryToDraft(row.id)}>
                        Apply memory
                      </Button>
                    </div>
                  ) : (
                    <div className="mt-2 text-xs text-slate-500">Suggestion source: bank description rules.</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <Button onClick={importReviewedBankRows} disabled={bankImportReviewRows.length === 0}>Import reviewed rows</Button>
          <Button variant="secondary" onClick={() => setBankImportReviewOpen(false)}>Cancel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function statusBadgeClass(tone) {
  if (tone === "ready") return "!bg-emerald-100 !text-emerald-700";
  if (tone === "warning") return "!bg-amber-100 !text-amber-800";
  if (tone === "info") return "!bg-blue-100 !text-blue-700";
  return "!bg-slate-100 !text-slate-700";
}

function statusCardTone(label, warningLabels = []) {
  return warningLabels.includes(label) ? "warning" : "ready";
}

export function TransactionDetailsDialog({
  canDeleteRecords,
  canReconcileRecords,
  currency,
  dialogContentLgClass,
  editReturnView,
  handleClearSelectedTxnOwnerUseOverride,
  handleDeleteSelectedTxn,
  handleDuplicateSelectedTxn,
  handleEditSelectedTxn,
  handleCreateAssetFromSelectedTxn,
  handleMarkSelectedTxnCapitalImprovement,
  handleMarkSelectedTxnTaxReviewed,
  handleMarkSelectedTxnRepair,
  handleToggleSelectedTxnReconciled,
  handleToggleSelectedTxnTaxChecked,
  saveSelectedTiming, handleUseSelectedTxnDateAsServicePeriod,
  handleVoidSelectedTxn,
  isTaxReviewRelevantTransaction,
  onTransactionInlineAttachmentChange,
  open,
  openDocumentPreview,
  openTransactionInlineAttachmentPicker,
  propertyNameById,
  selectedTransactionDocuments,
  relatedLeases = [],
  openRelatedLease,
  parentLeaseId,
  selectedTxn,
  rentalUse, deductible, todayIso, escrowDisbursements, bankImportRows,
  selectedTxnReview,
  selectedTxnReviewFocusKey,
  selectedTxnLinkedWorkOrder,
  selectedTxnReconcileWarning,
  selectedTxnReconcileWarningText,
  selectedTxnToggleReconcileDisabled,
  setSelectedTxn,
  txnInlineAttachmentInputRef,
  view,
  confirmAndDeleteDocument,
}) {
  const [detailSection, setDetailSection] = useState("overview");
  useEffect(() => {
    setDetailSection(selectedTxnReviewFocusKey ? "review" : "overview");
    setSelectedFileId("");
  }, [selectedTxn?.id, selectedTxnReviewFocusKey]);
  const [selectedFileId, setSelectedFileId] = useState("");
  const previewFile = selectedTransactionDocuments.find((file) => file.id === selectedFileId) || selectedTransactionDocuments[0];
  const selectedIssueKeys = new Set((selectedTxnReview?.issues || []).map((issue) => issue.key));
  const selectedTxnIsTaxRelevant = selectedTxn ? isTaxReviewRelevantTransaction(selectedTxn) : false;
  const selectedTxnDocumentCount = selectedTransactionDocuments?.length || 0;
  const selectedTxnReconciliationLabel = selectedTxn ? transactionReconciliationStatusLabel(selectedTxn) : "";
  const selectedTxnSupportLabel = selectedTxn
    ? transactionSupportStatusLabel(selectedTxn, {
        missingReceipt: selectedIssueKeys.has("missing_receipt"),
        documentCount: selectedTxnDocumentCount,
      })
    : "";
  const selectedTxnTaxLabel = selectedTxn ? transactionTaxStatusLabel(selectedTxn, selectedTxnReview?.readiness, selectedTxnIsTaxRelevant) : "";
  const selectedTxnCategoryLabel = selectedTxn ? transactionCategoryStatusLabel(selectedTxn) : "";
  const selectedTxnScheduleLabel = selectedTxn ? transactionScheduleLabel(selectedTxn) : "";
  const allocation = selectedTxn?.type === "Expense" ? transactionAllocation(selectedTxn, rentalUse, deductible) : null;
  const timing = selectedTxn && ordinaryExpense(selectedTxn) ? expenseRecognition(selectedTxn, todayIso, escrowDisbursements) : null;
  const evidence = paymentEvidence(selectedTxn || {}, todayIso);
  const selectedTxnStatusCards = selectedTxn
    ? [
        {
          key: "source",
          label: "Source",
          value: selectedTxnReconciliationLabel,
          helper: selectedTxn.bankImportId ? "Imported bank row" : "Manual ledger entry",
          tone: statusCardTone(selectedTxnReconciliationLabel, ["Needs bank match"]),
        },
        {
          key: "support",
          label: "Support",
          value: selectedTxnSupportLabel,
          helper: selectedTxnDocumentCount > 0 ? `${selectedTxnDocumentCount} file${selectedTxnDocumentCount === 1 ? "" : "s"} attached` : "No linked files",
          tone: statusCardTone(selectedTxnSupportLabel, ["Receipt missing"]),
        },
        {
          key: "tax",
          label: "Tax",
          value: selectedTxnTaxLabel,
          helper: selectedTxnScheduleLabel || (selectedTxnIsTaxRelevant ? "Tax relevant" : "Ledger only"),
          tone: statusCardTone(selectedTxnTaxLabel, ["Needs tax review", "Review open"]),
        },
        {
          key: "category",
          label: "Category",
          value: selectedTxnCategoryLabel,
          helper: selectedTxn.type || "Transaction",
          tone: statusCardTone(selectedTxnCategoryLabel, ["Uncategorized", "Other", "Other expenses", "Other income"]),
        },
      ]
    : [];
  const issueActions = (issue) => {
    if (issue.key === "missing_receipt") return [{ key: "attach", label: "Attach document", icon: FilePlus2, onClick: openTransactionInlineAttachmentPicker }];
    if (issue.key === "missing_service_period") return [{ key: "period", label: "Use date as period", icon: CalendarRange, onClick: handleUseSelectedTxnDateAsServicePeriod }];
    if (issue.key === "owner_use_override") return [{ key: "owner-use", label: "Clear override", icon: CheckCircle2, onClick: handleClearSelectedTxnOwnerUseOverride }];
    if (issue.key === "possible_improvement") {
      return [
        { key: "repair", label: "Mark repair", icon: Hammer, onClick: handleMarkSelectedTxnRepair },
        { key: "capital", label: "Mark capital", icon: Landmark, onClick: handleMarkSelectedTxnCapitalImprovement },
      ];
    }
    if (issue.key === "capital_improvement_needs_asset") return [{ key: "asset", label: "Create asset", icon: Landmark, onClick: handleCreateAssetFromSelectedTxn, primary: true }];
    if (issue.key === "tax_open" || issue.key === "de_minimis_review") return [{ key: "tax", label: "Mark tax reviewed", icon: CheckCircle2, onClick: handleMarkSelectedTxnTaxReviewed }];
    if (issue.key === "unreconciled_import") return [{ key: "match", label: selectedTxn?.bankImportId ? "Mark bank matched" : "Mark accepted", icon: CheckCircle2, onClick: handleToggleSelectedTxnReconciled, disabled: !canReconcileRecords || selectedTxnToggleReconcileDisabled }];
    return [{ key: "edit", label: "Edit fields", icon: CheckCircle2, onClick: handleEditSelectedTxn }];
  };

  return (
    <RecordDetailPanel
      className="rt-transaction-detail"
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) setSelectedTxn(null);
      }}
    >

        {!selectedTxn ? (
          <DialogLoadFallback message="We could not load this transaction. Close and try opening it again." onClose={() => setSelectedTxn(null)} />
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,.9fr)]">
          <section className="min-w-0">
            <DialogHeader>
              <DialogTitle>{selectedTxn.description || selectedTxn.vendor || "Transaction"}</DialogTitle>
            </DialogHeader>
            <div className="mt-2 text-sm text-slate-700">
              {selectedTxn.date} | {propertyNameById[selectedTxn.propertyId] || selectedTxn.propertyId} | {formatTransactionUnitLabel(selectedTxn.unit)} | {selectedTxn.category}
            </div>
            <div className={`mt-1 text-lg font-semibold tabular-nums ${selectedTxn.type === "Expense" ? "text-rose-700" : selectedTxn.type === "Income" ? "text-emerald-700" : "text-slate-900"}`}>{currency(selectedTxn.amount)}</div>
            {selectedTxn.category === "Auto and travel" && Number(selectedTxn.mileageMiles || 0) > 0 ? (
              <div className="mt-1 text-xs text-slate-500">
                Mileage support: {Number(selectedTxn.mileageMiles || 0)} miles
                {Number(selectedTxn.mileageRate || 0) > 0 ? ` x ${currency(Number(selectedTxn.mileageRate || 0))}/mi` : ""}
              </div>
            ) : null}
            {allocation && <section aria-label="Tax allocation and payment evidence" className="mt-3 rounded-lg border bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-1"><strong>Tax allocation</strong><span>{allocation.override ? "Owner-use override active" : "No owner-use override"}</span></div>
              <dl className="my-2 grid gap-2 sm:grid-cols-3 tabular-nums">
                <div><dt>Rental {allocation.rentalPct}%</dt><dd>{currency(allocation.rentalAmount)}</dd></div>
                <div><dt>Owner {allocation.ownerPct}%</dt><dd>{currency(allocation.ownerAmount)}</dd></div>
                <div><dt>{timing && !timing.date ? "Potential deduction" : "Deductible"}</dt><dd>{allocation.deductibleAmount == null ? "Check allocation" : currency(allocation.deductibleAmount)}</dd></div>
              </dl>
              {timing && <div className="mb-2 rounded border bg-white p-2 text-xs">
                <div>{selectedTxn.expenseTiming && !selectedTxn.expenseTiming.originalDateUnclassified ? "Bill / purchase" : "Original ledger date"}: {selectedTxn.date} · Scheduled: {selectedTxn.expenseTiming?.scheduledDate || "Not recorded"}</div>
                <div>{isCard(selectedTxn) ? "Merchant charge" : "Actual payment"}: {timing.date || "Unconfirmed"} · {timing.date ? "Cash-basis year " + timing.date.slice(0, 4) : "Excluded from ordinary cash expenses"}</div>
                <div>{timing.reason} · Evidence: {selectedTxn.sourceConfirmation?.status || "No payment confirmation recorded"}</div>
                {saveSelectedTiming && <TimingReviewEditor bankRows={bankImportRows} key={selectedTxn.id} txn={selectedTxn} todayIso={todayIso} save={saveSelectedTiming} />}
              </div>}
              <p>{evidence.payment} · {evidence.matched ? "Bank matched" : "No bank match"} · {evidence.taxReviewed ? "Tax reviewed" : "Tax review open"}</p>
              {evidence.scheduled && <p className="mt-1 text-xs text-amber-800">A scheduled autopay alone does not verify payment. Check the actual payment date and reporting year.</p>}
            </section>}
            <nav aria-label="Transaction detail sections" className="mt-3 flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
              {[["overview", "Overview"], ["review", `Review (${selectedTxnReview?.issues?.length || 0})`], ["files", `Files (${selectedTransactionDocuments.length})`]].map(([key, label]) => <Button key={key} size="sm" variant={detailSection === key ? "default" : "ghost"} aria-pressed={detailSection === key} onClick={() => setDetailSection(key)}>{label}</Button>)}
            </nav>
            <div hidden={detailSection !== "overview"}>
              <dl className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 text-sm">
                {[["Vendor / payee", selectedTxn.vendor || selectedTxn.paidFrom || "Not recorded"], ["Service period", selectedTxn.servicePeriodStart && selectedTxn.servicePeriodEnd ? `${selectedTxn.servicePeriodStart} to ${selectedTxn.servicePeriodEnd}` : "Not recorded"], ["Rent reporting month", formatRentReportingMonth(selectedTxn)], ["Notes", selectedTxn.notes]].filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 break-words text-slate-800">{value}</dd></div>)}
              </dl>
            {(selectedTxn.fromAccount || selectedTxn.toAccount) && <p className="mt-3 text-xs text-slate-600">Account route: {selectedTxn.fromAccount || "Unknown source"} to {selectedTxn.toAccount || "Unknown destination"}</p>}
            {selectedTxn.sourceConfirmation?.text && <details className="mt-3 rounded border border-slate-200 p-3 text-xs"><summary className="cursor-pointer font-semibold">Source confirmation | {selectedTxn.sourceConfirmation.status} | {selectedTxn.sourceConfirmation.provider || "Provider not identified"}</summary><p className="mt-2">Reference: {selectedTxn.sourceConfirmation.reference || "Not recorded"}. Bank matching is separate.</p><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words font-sans">{selectedTxn.sourceConfirmation.text}</pre></details>}
            {relatedLeases.length > 0 ? <section aria-label="Linked lease payments" className="rt-linked-lease mt-3 rounded-lg border border-violet-200 bg-violet-50/60 p-3">
              <div className="text-sm font-semibold text-slate-900">Lease payment records</div>
              <p className="mt-1 text-xs text-slate-600">Linked through recorded tenant ledger entries.</p>
              <div className="mt-2 flex flex-wrap gap-2">{relatedLeases.map((lease) => <Button key={lease.id} size="sm" variant="secondary" disabled={Boolean(parentLeaseId && parentLeaseId !== lease.id)} onClick={() => openRelatedLease(lease)}>{parentLeaseId === lease.id ? "Return to payments" : `Open payments for ${lease.tenantName || lease.unit}`}</Button>)}</div>
            </section> : null}
            <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {selectedTxnStatusCards.map((card) => (
                <div key={`txn-status-${card.key}`} className="rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2">
                  <div className="text-[11px] font-medium uppercase text-slate-500">{card.label}</div>
                  <Badge variant="secondary" className={`mt-1 ${statusBadgeClass(card.tone)}`}>
                    {card.value}
                  </Badge>
                  <div className="mt-1 text-[11px] leading-4 text-slate-500">{card.helper}</div>
                </div>
              ))}
            </div>
            </div>
            <div hidden={detailSection !== "review"}>
            <div className="mt-3 rounded border border-blue-200 bg-blue-50/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-slate-900">Guided review</div>
                  <div className="mt-1 text-xs text-slate-600">
                    {selectedTxnReview?.readiness?.key === "ready"
                      ? "This transaction is ready for Tax Center in the current review rules."
                      : "Clear the items below or edit the transaction fields before this feeds Tax Center cleanly."}
                  </div>
                </div>
                <Badge variant="secondary" className={readinessBadgeClass(selectedTxnReview?.readiness || "needs_review")}>
                  {selectedTxnReview?.readiness?.label || "Review"}
                </Badge>
              </div>
              {selectedTxnReview?.issues?.length > 0 ? (
                <div className="mt-3 space-y-2">
                  {selectedTxnReview.issues.map((issue) => (
                    <div
                      key={`${selectedTxn.id}-detail-${issue.key}`}
                      className={`rounded border px-3 py-2 text-xs ${selectedTxnReviewFocusKey === issue.key ? "border-blue-300 bg-white" : "border-blue-100 bg-blue-50/40"}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800">{issue.label}</div>
                          {issue.help ? <div className="mt-1 text-slate-600">{issue.help}</div> : null}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-1.5">
                          {issueActions(issue).map((action) => {
                            const ActionIcon = action.icon;
                            return (
                              <Button key={`${issue.key}-${action.key}`} size="sm" variant={action.primary ? "default" : "secondary"} className="h-7 gap-1 px-2 text-xs" disabled={action.disabled} onClick={action.onClick}>
                                <ActionIcon className="h-3.5 w-3.5" aria-hidden="true" />
                                {action.label}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              {selectedTxnReview?.issues?.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={handleMarkSelectedTxnTaxReviewed}>
                    Mark reviewed for tax
                  </Button>
                  {selectedTxnReview.issues.some((issue) => issue.key === "missing_service_period") ? (
                    <Button size="sm" variant="secondary" onClick={handleUseSelectedTxnDateAsServicePeriod}>
                      Use date as service period
                    </Button>
                  ) : null}
                  {selectedTxnReview.issues.some((issue) => issue.key === "owner_use_override") ? (
                    <Button size="sm" variant="secondary" onClick={handleClearSelectedTxnOwnerUseOverride}>
                      Clear owner-use override
                    </Button>
                  ) : null}
                  {selectedTxnReview.issues.some((issue) => issue.key === "missing_receipt") ? (
                    <Button size="sm" variant="secondary" onClick={openTransactionInlineAttachmentPicker}>
                      Attach document
                    </Button>
                  ) : null}
                  {selectedTxnReview.issues.some((issue) => issue.key === "possible_improvement" || issue.key === "capital_improvement_needs_asset") ? (
                    <>
                      {selectedTxnReview.issues.some((issue) => issue.key === "possible_improvement") ? (
                        <>
                          <Button size="sm" variant="secondary" onClick={handleMarkSelectedTxnRepair}>
                            Mark as repair
                          </Button>
                          <Button size="sm" variant="secondary" onClick={handleMarkSelectedTxnCapitalImprovement}>
                            Mark capital improvement
                          </Button>
                        </>
                      ) : null}
                      <Button size="sm" onClick={handleCreateAssetFromSelectedTxn}>
                        Create asset
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
            </div>
            <div hidden={detailSection !== "files"}>
            <div className="mt-3 rounded border border-slate-200 p-3">
              <div className="text-sm font-medium">Receipts & files</div>
              <input ref={txnInlineAttachmentInputRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={onTransactionInlineAttachmentChange} />
              <div className="mt-2">
                <Button size="sm" variant="secondary" onClick={openTransactionInlineAttachmentPicker}>Attach receipt/PDF</Button>
              </div>
              {selectedTransactionDocuments.length === 0 && <div className="mt-3"><FileEmptyState title="No files attached to this transaction yet.">Attach a receipt or PDF to keep its support with this transaction.</FileEmptyState></div>}
              {selectedTransactionDocuments.map((document) => (
                <div key={document.id} className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-sm">
                  <span className="min-w-0 flex-1 basis-48 break-words">{document.name}</span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setSelectedFileId(document.id)}>Preview</Button>
                    <Button size="sm" variant="destructive" onClick={() => confirmAndDeleteDocument(document)}>Remove</Button>
                  </div>
                </div>
              ))}
            </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={handleEditSelectedTxn}>Edit</Button>
              <Button variant="secondary" onClick={handleDuplicateSelectedTxn}>Duplicate</Button>
              <details className="w-full order-last rounded-lg border border-slate-200 bg-slate-50 p-3">
                <summary className="cursor-pointer text-sm font-medium text-slate-700">More actions</summary>
                <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={!canReconcileRecords || selectedTxnToggleReconcileDisabled}
                onClick={handleToggleSelectedTxnReconciled}
              >
                {selectedTxn.reconciled ? "Mark not accepted" : selectedTxn.bankImportId ? "Mark bank matched" : "Mark accepted"}
              </Button>
              {isTaxReviewRelevantTransaction(selectedTxn) && (
                <Button variant="secondary" onClick={handleToggleSelectedTxnTaxChecked}>
                  {selectedTxn.taxChecked ? "Mark tax unchecked" : "Mark tax checked"}
                </Button>
              )}
              {selectedTxnReview?.issues?.length > 0 ? (
                <Button variant="secondary" onClick={handleEditSelectedTxn}>
                  Review tax fields
                </Button>
              ) : null}
              <Button variant="secondary" onClick={handleVoidSelectedTxn}>
                <Archive className="mr-1 h-4 w-4" />
                Void
              </Button>
              <Button variant="destructive" onClick={handleDeleteSelectedTxn} disabled={!canDeleteRecords}>
                <Trash2 className="mr-1 h-4 w-4" />
                Delete
              </Button>
                </div>
                <div className="mt-2 text-xs text-slate-500">Void keeps a historical record. Delete permanently removes the transaction.</div>
              </details>
              <Button variant="secondary" onClick={() => setSelectedTxn(null)}>Close</Button>
            </div>
            {selectedTxnReconcileWarning && (
              <div className="mt-2 text-xs text-amber-700">
                Linked work order is {selectedTxnLinkedWorkOrder?.status}. {selectedTxnReconcileWarningText}
              </div>
            )}
          </section>
          <aside className="min-w-0 lg:sticky lg:top-0 lg:self-start"><RecordFilePreview document={previewFile} onOpenFull={openDocumentPreview} /></aside>
          </div>
        )}
    </RecordDetailPanel>
  );
}

export function DeleteTransactionDialog({
  confirmDeleteTransaction,
  currency,
  dialogContentLgClass,
  open,
  setTxnToDelete,
  txnToDelete,
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) setTxnToDelete(null);
      }}
    >
      <DialogContent className={dialogContentLgClass}>
        {!txnToDelete ? (
          <DialogLoadFallback message="We could not load this delete confirmation. Close and try again." onClose={() => setTxnToDelete(null)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Delete transaction?</DialogTitle>
            </DialogHeader>
            <div className="mt-2 text-sm text-slate-700">
              This will permanently remove <span className="font-medium">{txnToDelete.description}</span> ({txnToDelete.date}, {currency(txnToDelete.amount)}).
            </div>
            <div className="mt-3 flex gap-2">
              <Button variant="destructive" onClick={confirmDeleteTransaction}>
                Confirm delete
              </Button>
              <Button variant="secondary" onClick={() => setTxnToDelete(null)}>Cancel</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TaxPrintDialog({
  dialogContentLgClass,
  formatPropertyLabel,
  formatUnitLabel,
  onPrint,
  open,
  properties,
  propertyFilter,
  setTaxPrintDialogOpen,
  setTaxPrintProperty,
  setTaxPrintScope,
  setTaxPrintUnit,
  taxPrintProperty,
  taxPrintScope,
  taxPrintUnit,
  taxPrintUnitOptions,
  unitFilter,
  yearFilter,
}) {
  return (
    <Dialog open={open} onOpenChange={setTaxPrintDialogOpen}>
      <DialogContent className={dialogContentLgClass}>
        <DialogHeader>
          <DialogTitle>Print Tax Report</DialogTitle>
        </DialogHeader>
        <div className="mt-3 space-y-3 text-sm">
          <div>
            <Label>Print scope</Label>
            <Select value={taxPrintScope} onValueChange={setTaxPrintScope}>
              <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="current">Current selection</SelectItem>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="property_unit">By property/unit</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {taxPrintScope === "property_unit" && (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Label>Property</Label>
                <Select value={taxPrintProperty} onValueChange={setTaxPrintProperty}>
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All properties</SelectItem>
                    {properties.map((property) => <SelectItem key={property.id} value={property.id}>{property.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Unit</Label>
                <Select value={taxPrintUnit} onValueChange={setTaxPrintUnit}>
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {taxPrintUnitOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-600">
            Printing year {yearFilter} | {formatPropertyLabel(taxPrintScope === "current" ? propertyFilter : taxPrintScope === "all" ? "all" : taxPrintProperty)} | {formatUnitLabel(taxPrintScope === "current" ? unitFilter : taxPrintScope === "all" ? "all" : taxPrintUnit)}
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          <Button onClick={onPrint}>Print</Button>
          <Button variant="secondary" onClick={() => setTaxPrintDialogOpen(false)}>Cancel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
