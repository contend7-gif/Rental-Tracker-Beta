import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, ArrowRight, Building2, CalendarDays, ChevronDown, FilePlus2, Home, Landmark, PlusCircle, Receipt, Search, Wallet, Wrench } from "lucide-react";
import { getWorkspaceFilterVisibility } from "./workspaceFilterVisibility.js";
import { reportingYears } from "./useAppDateScopes.js";

const newActionIcons = {
  transaction: Receipt,
  lease: CalendarDays,
  workOrder: Wrench,
  document: FilePlus2,
  property: Building2,
  asset: Wallet,
  loan: Landmark,
};

export function AppHeaderCard({
  navigation,
  currentView,
  dashboardAsOfDate,
  dashboardFiltersSummary,
  filterControls,
  notice,
  openGlobalSearch,
  prefetchDialog,
  primaryAction,
  settingsSavedText,
  settingsSavedVisible,
  view,
}) {
  const filterVisibility = getWorkspaceFilterVisibility(view);
  const showFilterControls = Boolean(filterControls && filterVisibility);
  const ViewIcon = currentView.icon;
  const viewIconTone = currentView.tone || "border-teal-100 bg-teal-50 text-teal-700";
  const dashboardAsOfLabel = /^\d{4}-\d{2}-\d{2}$/.test(String(dashboardAsOfDate || ""))
    ? new Date(`${dashboardAsOfDate}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : dashboardAsOfDate;
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const newMenuRef = useRef(null);

  useEffect(() => {
    if (!newMenuOpen) return undefined;
    newMenuRef.current?.querySelector('[role="menuitem"]')?.focus();
    const closeFromOutside = (event) => {
      if (!newMenuRef.current?.contains(event.target)) setNewMenuOpen(false);
    };
    const closeFromKeyboard = (event) => {
      if (event.key === "Escape") { setNewMenuOpen(false); newMenuRef.current?.querySelector("button")?.focus(); }
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [newMenuOpen]);

  const primaryActionButton = primaryAction?.items?.length ? (
    <div ref={newMenuRef} className="relative shrink-0 self-center">
      <Button
        size="sm"
        className="!h-10 min-w-24 rounded-md font-semibold"
        onClick={() => setNewMenuOpen((open) => !open)}
        aria-expanded={newMenuOpen}
        aria-haspopup="menu"
      >
        <PlusCircle className="h-4 w-4" />
        {primaryAction.label}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${newMenuOpen ? "rotate-180" : ""}`} />
      </Button>
      {newMenuOpen ? (
        <div role="menu" onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')];
          const current = items.indexOf(document.activeElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }} className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 px-3 py-2.5">
            <div className="text-sm font-semibold text-slate-950">Create new</div>
            <div className="mt-0.5 text-xs text-slate-500">Choose the record you want to add.</div>
          </div>
          <div className="grid gap-1 p-2">
            {primaryAction.items.map((action) => {
              const ActionIcon = newActionIcons[action.key] || PlusCircle;
              return (
                <button
                  key={action.key}
                  type="button"
                  role="menuitem"
                  className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-slate-100 focus-visible:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  onClick={() => {
                    setNewMenuOpen(false);
                    newMenuRef.current?.querySelector("button")?.focus();
                    action.onClick();
                  }}
                  onMouseEnter={() => action.prefetchKey && prefetchDialog(action.prefetchKey)}
                  onFocus={() => action.prefetchKey && prefetchDialog(action.prefetchKey)}
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-teal-700">
                    <ActionIcon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">{action.label}</span>
                    <span className="mt-0.5 block text-xs leading-4 text-slate-500">{action.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  ) : primaryAction ? (
    <Button
      size="sm"
      className="!h-10 shrink-0 self-center rounded-md font-semibold"
      onClick={primaryAction.onClick}
      onMouseEnter={() => prefetchDialog(primaryAction.prefetchKey)}
      onFocus={() => prefetchDialog(primaryAction.prefetchKey)}
      onTouchStart={() => prefetchDialog(primaryAction.prefetchKey)}
    >
      <PlusCircle className="h-4 w-4" />
      {primaryAction.label}
    </Button>
  ) : null;

  const dashboardFilterControls = showFilterControls ? (
    <div className="rt-scope-fields">
      {filterVisibility.year ? <label className="rt-scope-field rt-scope-year">
        <span className="rt-scope-label flex items-center gap-1 text-slate-500"><CalendarDays className="h-2.5 w-2.5 text-teal-700" />Year</span>
        <Select value={filterControls.yearFilter} onValueChange={filterControls.setYearFilter}>
          <SelectTrigger aria-label="Year" className="!h-5 !min-h-0 appearance-none overflow-hidden !border-0 !bg-transparent !px-0 !py-0 !pr-4 !text-xs font-semibold !leading-5 !shadow-none focus:!ring-0"><SelectValue /></SelectTrigger>
          <SelectContent>{reportingYears(filterControls.yearFilter).map(year => <SelectItem key={year} value={year}>{year}</SelectItem>)}</SelectContent>
        </Select>
        <ChevronDown className="pointer-events-none absolute bottom-1.5 right-2 h-3 w-3 text-slate-500" />
      </label> : null}
      {filterVisibility.property ? <label className="rt-scope-field rt-scope-property">
        <span className="rt-scope-label flex items-center gap-1 text-slate-500"><Building2 className="h-2.5 w-2.5 text-teal-700" />Property</span>
        <Select value={filterControls.propertyFilter} onValueChange={filterControls.setPropertyFilter}>
          <SelectTrigger aria-label="Property" className="!h-5 !min-h-0 appearance-none overflow-hidden !border-0 !bg-transparent !px-0 !py-0 !pr-4 !text-xs font-semibold !leading-5 !shadow-none focus:!ring-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All properties</SelectItem>
            {filterControls.properties.map((property) => <SelectItem key={property.id} value={property.id}>{property.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <ChevronDown className="pointer-events-none absolute bottom-1.5 right-2 h-3 w-3 text-slate-500" />
      </label> : null}
      {filterVisibility.unit ? <label className="rt-scope-field rt-scope-unit">
        <span className="rt-scope-label flex items-center gap-1 text-slate-500"><Home className="h-2.5 w-2.5 text-teal-700" />Unit</span>
        <Select value={filterControls.unitFilter} onValueChange={filterControls.setUnitFilter}>
          <SelectTrigger aria-label="Unit" className="!h-5 !min-h-0 appearance-none overflow-hidden !border-0 !bg-transparent !px-0 !py-0 !pr-4 !text-xs font-semibold !leading-5 !shadow-none focus:!ring-0" disabled={filterControls.propertyFilter === "all"}><SelectValue /></SelectTrigger>
          <SelectContent>{filterControls.unitFilterOptions.map((unitOpt) => <SelectItem key={unitOpt.value} value={unitOpt.value}>{unitOpt.value === "Shared" ? "Shared expenses" : unitOpt.label}</SelectItem>)}</SelectContent>
        </Select>
        <ChevronDown className="pointer-events-none absolute bottom-1.5 right-2 h-3 w-3 text-slate-500" />
      </label> : null}
    </div>
  ) : null;

  return (
    <>
    <Card className="rt-header-card overflow-visible border-slate-200 bg-white">
      <CardContent className="rt-header-content flex flex-col justify-center px-4 py-2.5">
        <div className={`rt-header-layout ${showFilterControls ? "rt-header-with-scope" : ""}`}>
        <div className="rt-header-heading flex min-w-0 items-center gap-3">
          {ViewIcon ? (
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${viewIconTone}`}>
              <ViewIcon className="h-5 w-5" aria-hidden="true" />
            </div>
          ) : null}
          <div className="min-w-0">
            <h2 className={`rt-page-title ${view === "operations" ? "whitespace-normal !text-xl" : "truncate"}`}>{currentView.title}</h2>
            {currentView.description && view !== "dashboard" ? <div className="rt-page-subtitle mt-0.5">{currentView.description}</div> : null}
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-500">
            {view === "dashboard" && dashboardAsOfLabel ? (
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="h-3.5 w-3.5" />
                As of {dashboardAsOfLabel}
              </span>
            ) : null}
            </div>
          </div>
        </div>
        {showFilterControls && <div className="rt-scope-toolbar" aria-label="Workspace scope">
          {dashboardFilterControls}
          {(filterControls.propertyFilter !== "all" || filterControls.unitFilter !== "all") && <Button variant="ghost" size="sm" onClick={() => { filterControls.setPropertyFilter("all"); filterControls.setUnitFilter("all"); }} className="rt-scope-reset" aria-label="Reset property scope" title="Show all properties and units for the selected year">Reset</Button>}
        </div>}
        <div className="rt-header-actions flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex gap-1" aria-label="Navigation history">
            <Button variant="secondary" disabled={!navigation?.canGoBack} onClick={navigation?.goBack} aria-label="Go back" aria-keyshortcuts="Alt+ArrowLeft" title="Go back (Alt+Left)"><ArrowLeft className="h-4 w-4" /></Button>
            <Button variant="secondary" disabled={!navigation?.canGoForward} onClick={navigation?.goForward} aria-label="Go forward" aria-keyshortcuts="Alt+ArrowRight" title="Go forward (Alt+Right)"><ArrowRight className="h-4 w-4" /></Button>
          </div>
          <Button variant="secondary" onClick={openGlobalSearch} aria-keyshortcuts="Control+k Meta+k" className="!h-10" title="Search records and actions (Ctrl+K)"><Search className="h-4 w-4" />Search<span className="hidden text-xs text-slate-400 xl:inline">Ctrl K</span></Button>
          {primaryActionButton}
        </div>
        </div>

      </CardContent>
    </Card>
    {(notice || settingsSavedVisible) && (
      <div role="status" className="w-full rounded-md border border-emerald-200 bg-emerald-50/90 px-3 py-2 text-xs font-medium text-emerald-800">
        {notice || settingsSavedText}
      </div>
    )}
    </>
  );
}
