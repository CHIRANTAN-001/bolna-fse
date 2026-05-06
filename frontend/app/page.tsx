"use client";

import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Banknote,
  CheckCircle2,
  Clock3,
  FileUp,
  History,
  IndianRupee,
  PhoneCall,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import {
  FormEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

const VERIFIED_NUMBERS = new Set(["+916289715257", "+919163730056"]);

type DashboardSummary = {
  total_loans: number;
  pending_loans: number;
  committed_loans: number;
  paid_loans: number;
  retry_due_loans: number;
  max_retry_reached_loans: number;
  total_recovered_amount: number;
};

type Loan = {
  id: string;
  external_loan_ref: string | null;
  loan_amount: number;
  due_date: string | null;
  status: "pending" | "committed" | "paid" | "closed";
  retry_count: number;
  max_retries: number;
  next_retry_at: string | null;
  last_called_at: string | null;
  customer_id: string;
  name: string;
  phone: string;
  last_call_status: string | null;
  last_call_outcome: string | null;
  last_commitment_date: string | null;
};

type PaginatedLoans = {
  items: Loan[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
};

type CallHistory = {
  id: string;
  call_id: string | null;
  status: string | null;
  outcome: string | null;
  commitment_date: string | null;
  transcript: string | null;
  duration: number | null;
  created_at: string;
};

type UploadResult = {
  imported_count: number;
  error_count: number;
  imported: Array<{
    row: number;
    customer_id: string;
    loan_id: string;
    external_loan_ref: string | null;
  }>;
  errors: Array<{ row: number; error: string }>;
};

type Toast = {
  id: number;
  variant: "warning" | "error" | "success";
  title: string;
  message: string;
};

type CreateLoanForm = {
  name: string;
  phone: string;
  loan_amount: string;
  due_date: string;
  external_loan_ref: string;
};

const emptyCreateForm: CreateLoanForm = {
  name: "",
  phone: "",
  loan_amount: "",
  due_date: "",
  external_loan_ref: "",
};

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) {
    let message = `Request failed with ${response.status}`;
    try {
      const body = await response.json();
      message = body.detail ?? message;
    } catch {
      message = await response.text();
    }
    throw new Error(message);
  }
  return response.json();
}

function formatCurrency(amount?: number | null) {
  if (amount == null) return "Rs 0";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDate(value?: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function formatDateTime(value?: string | null) {
  if (!value) return "Not called";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function statusClass(status?: string | null) {
  switch (status) {
    case "paid":
      return "bg-emerald-50 text-emerald-700 ring-emerald-200";
    case "committed":
      return "bg-sky-50 text-sky-700 ring-sky-200";
    case "closed":
      return "bg-zinc-100 text-zinc-700 ring-zinc-200";
    default:
      return "bg-amber-50 text-amber-700 ring-amber-200";
  }
}

function getCallBlockReason(loan: Loan) {
  if (!VERIFIED_NUMBERS.has(loan.phone)) return "Trial number not verified";
  if (loan.status === "paid" || loan.status === "closed") {
    return "Loan already resolved";
  }
  if (loan.retry_count >= loan.max_retries) return "Max retries reached";
  if (loan.next_retry_at && new Date(loan.next_retry_at) > new Date()) {
    return `Retry after ${formatDateTime(loan.next_retry_at)}`;
  }
  return null;
}

function parseCsvPreview(fileText: string) {
  const [headerLine, ...lines] = fileText.trim().split(/\r?\n/);
  const headers = headerLine?.split(",").map((header) => header.trim()) ?? [];
  return lines.slice(0, 5).map((line) => {
    const values = line.split(",").map((value) => value.trim());
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  });
}

export default function Home() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [filters, setFilters] = useState({
    status: "",
    retry_due: "",
    callable_only: false,
    search: "",
  });
  const [page, setPage] = useState(1);
  const pageSize = 8;
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<Record<string, string>[]>([]);
  const [createForm, setCreateForm] = useState<CreateLoanForm>(emptyCreateForm);
  // Tracks which individual loan IDs have a call in-flight.
  // Using a Set prevents double-clicks or concurrent calls for the same loan.
  const [callingLoanIds, setCallingLoanIds] = useState<Set<string>>(new Set());
  // Tracks which individual loan IDs are being marked as paid.
  // Using a Set prevents double-clicks on the mark-paid button.
  const [markingPaidLoanIds, setMarkingPaidLoanIds] = useState<Set<string>>(new Set());

  const [toasts, setToasts] = useState<Toast[]>([]);

  function showToast(variant: Toast["variant"], title: string, message: string) {
    const id = Date.now();
    setToasts((prev) => [...prev, { id, variant, title, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }

  function dismissToast(id: number) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  const loanQueryParams = useMemo(() => {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    if (filters.retry_due) params.set("retry_due", filters.retry_due);
    if (filters.callable_only) params.set("callable_only", "true");
    if (filters.search) params.set("search", filters.search);
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    return params.toString();
  }, [filters, page]);

  function updateFilters(nextFilters: typeof filters) {
    setPage(1);
    setFilters(nextFilters);
  }

  const summaryQuery = useQuery({
    queryKey: ["dashboard-summary"],
    queryFn: () => apiRequest<DashboardSummary>("/api/dashboard/summary"),
  });

  const loansQuery = useQuery({
    queryKey: ["loans", loanQueryParams],
    queryFn: () =>
      apiRequest<PaginatedLoans>(
        `/api/loans${loanQueryParams ? `?${loanQueryParams}` : ""}`
      ),
  });

  const selectedLoan = loansQuery.data?.items.find(
    (loan) => loan.id === selectedLoanId
  );

  const callsQuery = useQuery({
    queryKey: ["loan-calls", selectedLoanId],
    queryFn: () => apiRequest<CallHistory[]>(`/api/loans/${selectedLoanId}/calls`),
    enabled: Boolean(selectedLoanId),
  });

  const invalidateDashboard = () => {
    queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    queryClient.invalidateQueries({ queryKey: ["loans"] });
    if (selectedLoanId) {
      queryClient.invalidateQueries({ queryKey: ["loan-calls", selectedLoanId] });
    }
  };

  const createMutation = useMutation({
    mutationFn: (payload: CreateLoanForm) =>
      apiRequest<{ customer_id: string; loan_id: string }>("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: payload.name,
          phone: payload.phone,
          loan_amount: Number(payload.loan_amount),
          due_date: payload.due_date,
          external_loan_ref: payload.external_loan_ref || null,
        }),
      }),
    onSuccess: () => {
      setCreateForm(emptyCreateForm);
      invalidateDashboard();
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      return apiRequest<UploadResult>("/api/loans/upload", {
        method: "POST",
        body: formData,
      });
    },
    onSuccess: () => {
      setSelectedFile(null);
      setCsvPreview([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
      invalidateDashboard();
    },
  });

  const callMutation = useMutation({
    mutationFn: (loanId: string) => {
      // Guard: if this specific loan is already being called, do nothing.
      // This is the primary double-click / accidental re-trigger defence.
      if (callingLoanIds.has(loanId)) return Promise.reject(new Error("Call already in progress"));
      setCallingLoanIds((prev) => new Set(prev).add(loanId));
      return apiRequest(`/api/loans/${loanId}/call`, { method: "POST" });
    },
    onSuccess: (_data, loanId) => {
      setCallingLoanIds((prev) => {
        const next = new Set(prev);
        next.delete(loanId);
        return next;
      });
      invalidateDashboard();
    },
    onError: (_err, loanId) => {
      // Always release the lock so the user can retry after a real failure.
      setCallingLoanIds((prev) => {
        const next = new Set(prev);
        next.delete(loanId);
        return next;
      });
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: (loanId: string) => {
      // Guard: if this specific loan is already being marked as paid, do nothing.
      if (markingPaidLoanIds.has(loanId)) return Promise.reject(new Error("Mark paid already in progress"));
      setMarkingPaidLoanIds((prev) => new Set(prev).add(loanId));
      return apiRequest(`/api/loans/${loanId}/mark-paid`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
    },
    onSuccess: (_data, loanId) => {
      setMarkingPaidLoanIds((prev) => {
        const next = new Set(prev);
        next.delete(loanId);
        return next;
      });
      invalidateDashboard();
    },
    onError: (_err, loanId) => {
      // Always release the lock so the user can retry after a real failure.
      setMarkingPaidLoanIds((prev) => {
        const next = new Set(prev);
        next.delete(loanId);
        return next;
      });
    },
  });

  function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    createMutation.mutate(createForm);
  }

  async function handleFileChange(file: File | null) {
    setSelectedFile(file);
    if (!file) {
      setCsvPreview([]);
      return;
    }
    const text = await file.text();
    setCsvPreview(parseCsvPreview(text));
  }

  const summary = summaryQuery.data;
  const loansPage = loansQuery.data;
  const loans = loansPage?.items ?? [];

  return (
    <main className="min-h-screen bg-[#f7f8fb] text-slate-950">
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-8 lg:px-8">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              {/* <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-700">
                <ShieldCheck size={16} />
                Bolna trial: 2 verified demo numbers enabled
              </div> */}
              <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-slate-950">
                FinCare loan recovery operations
              </h1>
              <p className="mt-3 max-w-2xl text-base leading-7 text-slate-600">
                Upload overdue borrowers, trigger Voice AI calls, capture repayment
                commitments, and stop repeat calls once a loan is paid.
              </p>
            </div>
            <button
              onClick={() => {
                summaryQuery.refetch();
                loansQuery.refetch();
              }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50"
            >
              <RefreshCw size={17} />
              Refresh
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
            <MetricCard
              icon={<Banknote size={19} />}
              label="Total loans"
              value={summary?.total_loans ?? 0}
            />
            <MetricCard
              icon={<Clock3 size={19} />}
              label="Pending"
              value={summary?.pending_loans ?? 0}
            />
            <MetricCard
              icon={<PhoneCall size={19} />}
              label="Committed"
              value={summary?.committed_loans ?? 0}
            />
            <MetricCard
              icon={<CheckCircle2 size={19} />}
              label="Paid"
              value={summary?.paid_loans ?? 0}
            />
            <MetricCard
              icon={<RefreshCw size={19} />}
              label="Retry due"
              value={summary?.retry_due_loans ?? 0}
            />
            <MetricCard
              icon={<IndianRupee size={19} />}
              label="Recovered"
              value={formatCurrency(summary?.total_recovered_amount ?? 0)}
            />
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-5 px-6 py-6 lg:grid-cols-[minmax(320px,380px)_1fr] lg:px-8">
        <div className="space-y-5">
          <Panel title="Create single loan" icon={<UserPlus size={18} />}>
            <form className="space-y-3" onSubmit={handleCreateSubmit}>
              <TextInput
                label="Customer name"
                value={createForm.name}
                onChange={(value) => setCreateForm({ ...createForm, name: value })}
                placeholder="Chirantan Das"
                required
              />
              <TextInput
                label="Phone"
                value={createForm.phone}
                onChange={(value) => setCreateForm({ ...createForm, phone: value })}
                placeholder="+916289715257"
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <TextInput
                  label="Loan amount"
                  type="number"
                  value={createForm.loan_amount}
                  onChange={(value) =>
                    setCreateForm({ ...createForm, loan_amount: value })
                  }
                  placeholder="100000"
                  required
                />
                <TextInput
                  label="Due date"
                  type="date"
                  value={createForm.due_date}
                  onChange={(value) =>
                    setCreateForm({ ...createForm, due_date: value })
                  }
                  required
                />
              </div>
              <TextInput
                label="External loan ref"
                value={createForm.external_loan_ref}
                onChange={(value) =>
                  setCreateForm({ ...createForm, external_loan_ref: value })
                }
                placeholder="LN-1001"
              />
              <ActionError error={createMutation.error} />
              <button
                disabled={createMutation.isPending}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-slate-950 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <UserPlus size={17} />
                {createMutation.isPending ? "Creating..." : "Create loan"}
              </button>
            </form>
          </Panel>

          <Panel title="Upload borrower CSV" icon={<FileUp size={18} />}>
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={(event) =>
                  handleFileChange(event.target.files?.[0] ?? null)
                }
                className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-md file:border-0 file:bg-white file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700"
              />
              <p className="mt-3 text-xs leading-5 text-slate-500">
                Required: name, phone, loan_amount, due_date. Optional:
                external_loan_ref.
              </p>
            </div>
            {csvPreview.length > 0 && (
              <div className="mt-4 overflow-hidden rounded-lg border border-slate-200">
                <div className="bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Preview
                </div>
                <div className="max-h-44 overflow-auto">
                  {csvPreview.map((row, index) => (
                    <div
                      key={`${row.phone}-${index}`}
                      className="grid grid-cols-2 gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-600"
                    >
                      <span className="font-medium text-slate-800">{row.name}</span>
                      <span>{row.phone}</span>
                      <span>{row.loan_amount}</span>
                      <span>{row.due_date}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <ActionError error={uploadMutation.error} />
            {uploadMutation.data && (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                Imported {uploadMutation.data.imported_count} rows,
                {` ${uploadMutation.data.error_count}`} errors.
              </div>
            )}
            <button
              disabled={!selectedFile || uploadMutation.isPending}
              onClick={() => selectedFile && uploadMutation.mutate(selectedFile)}
              className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Upload size={17} />
              {uploadMutation.isPending ? "Uploading..." : "Upload loans"}
            </button>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="Loan queue" icon={<Search size={18} />}>
            <div className="grid gap-3 lg:grid-cols-[1fr_160px_150px_150px]">
              <label className="relative">
                <Search
                  size={17}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={filters.search}
                  onChange={(event) =>
                    updateFilters({ ...filters, search: event.target.value })
                  }
                  placeholder="Search name, phone, ref"
                  className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3 text-sm outline-none transition focus:border-slate-500 focus:ring-4 focus:ring-slate-100"
                />
              </label>
              <select
                value={filters.status}
                onChange={(event) =>
                  updateFilters({ ...filters, status: event.target.value })
                }
                className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-slate-500 focus:ring-4 focus:ring-slate-100"
              >
                <option value="">All status</option>
                <option value="pending">Pending</option>
                <option value="committed">Committed</option>
                <option value="paid">Paid</option>
                <option value="closed">Closed</option>
              </select>
              <select
                value={filters.retry_due}
                onChange={(event) =>
                  updateFilters({ ...filters, retry_due: event.target.value })
                }
                className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-slate-500 focus:ring-4 focus:ring-slate-100"
              >
                <option value="">All retries</option>
                <option value="true">Retry due</option>
                <option value="false">Not due</option>
              </select>
              <label className="flex h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={filters.callable_only}
                  onChange={(event) =>
                    updateFilters({
                      ...filters,
                      callable_only: event.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-slate-950"
                />
                Callable
              </label>
            </div>

            <div className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="grid min-w-[980px] grid-cols-[1.2fr_150px_130px_140px_140px_230px] bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <span>Borrower</span>
                <span>Amount</span>
                <span>Status</span>
                <span>Retry</span>
                <span>Last result</span>
                <span>Actions</span>
              </div>
              <div className="h-[560px] overflow-auto">
                {loansQuery.isLoading ? (
                  <EmptyState label="Loading loans..." />
                ) : loans.length === 0 ? (
                  <EmptyState label="No loans match the current filters." />
                ) : (
                  loans.map((loan) => {
                    const blockReason = getCallBlockReason(loan);
                    return (
                      <div
                        key={loan.id}
                        className="grid min-w-[980px] grid-cols-[1.2fr_150px_130px_140px_140px_230px] items-center border-t border-slate-100 px-4 py-4 text-sm"
                      >
                        <div>
                          <button
                            onClick={() => setSelectedLoanId(loan.id)}
                            className="font-semibold text-slate-950 hover:underline"
                          >
                            {loan.name}
                          </button>
                          <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-500">
                            <span>{loan.phone}</span>
                            {loan.external_loan_ref && (
                              <span>Ref {loan.external_loan_ref}</span>
                            )}
                            {!VERIFIED_NUMBERS.has(loan.phone) && (
                              <span className="rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                                Unverified demo number
                              </span>
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="font-semibold">
                            {formatCurrency(loan.loan_amount)}
                          </div>
                          <div className="text-xs text-slate-500">
                            Due {formatDate(loan.due_date)}
                          </div>
                        </div>
                        <span
                          className={`w-fit rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${statusClass(
                            loan.status
                          )}`}
                        >
                          {loan.status}
                        </span>
                        <div>
                          <div className="font-medium">
                            {loan.retry_count}/{loan.max_retries}
                          </div>
                          <div className="text-xs text-slate-500">
                            {loan.next_retry_at
                              ? formatDateTime(loan.next_retry_at)
                              : "No retry date"}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium">
                            {loan.last_call_outcome ?? "No call"}
                          </div>
                          <div className="text-xs text-slate-500">
                            {loan.last_call_status ?? "Pending"}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(() => {
                            const isCallingThisLoan = callingLoanIds.has(loan.id);
                            // Detect an active Bolna call already running for this loan
                            const isInProgress = ["in-progress", "initiated", "ringing"].includes(
                              (loan.last_call_status ?? "").toLowerCase()
                            );
                            // Soft-blocked: show toast on click, do NOT disable (so handler fires)
                            const isSoftBlocked = isCallingThisLoan || isInProgress;
                            // Hard-blocked: backend eligibility rules — disable the button outright
                            const isHardBlocked = Boolean(blockReason);

                            const label = isCallingThisLoan
                              ? "Calling…"
                              : isInProgress
                              ? "In Progress"
                              : "Call";

                            const btnClass = isSoftBlocked
                              ? "inline-flex h-9 items-center gap-2 rounded-lg bg-amber-100 px-3 text-xs font-semibold text-amber-700 ring-1 ring-amber-300 cursor-not-allowed"
                              : "inline-flex h-9 items-center gap-2 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300";

                            return (
                              <button
                                disabled={isHardBlocked}
                                title={
                                  isCallingThisLoan
                                    ? "A call is already being placed — please wait"
                                    : isInProgress
                                    ? "An active Bolna call is in progress for this loan"
                                    : blockReason ?? "Trigger Bolna call"
                                }
                                onClick={() => {
                                  if (isCallingThisLoan) {
                                    showToast(
                                      "warning",
                                      "Call already being placed",
                                      "A call for this loan is already in flight. Please wait for it to complete before trying again."
                                    );
                                    return;
                                  }
                                  if (isInProgress) {
                                    showToast(
                                      "warning",
                                      "Call in progress",
                                      "This loan already has an active Bolna call running. Wait for it to finish before triggering another."
                                    );
                                    return;
                                  }
                                  callMutation.mutate(loan.id);
                                }}
                                className={btnClass}
                              >
                                <PhoneCall size={15} />
                                {label}
                              </button>
                            );
                          })()}
                          {loan.status !== "paid" && (
                            <button
                              disabled={markingPaidLoanIds.has(loan.id)}
                              onClick={() => {
                                if (markingPaidLoanIds.has(loan.id)) {
                                  showToast(
                                    "warning",
                                    "Already marking as paid",
                                    "This loan is already being marked as paid. Please wait for it to complete."
                                  );
                                  return;
                                }
                                markPaidMutation.mutate(loan.id);
                              }}
                              className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <CheckCircle2 size={15} />
                              {markingPaidLoanIds.has(loan.id) ? "Marking..." : "Paid"}
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedLoanId(loan.id)}
                            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                          >
                            <History size={15} />
                            History
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-slate-500">
                Showing page{" "}
                <span className="font-semibold text-slate-800">
                  {loansPage?.page ?? page}
                </span>{" "}
                of{" "}
                <span className="font-semibold text-slate-800">
                  {loansPage?.total_pages ?? 1}
                </span>{" "}
                ({loansPage?.total ?? 0} loans)
              </div>
              <div className="flex items-center gap-2">
                <button
                  disabled={page <= 1 || loansQuery.isFetching}
                  onClick={() => setPage((current) => Math.max(current - 1, 1))}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ChevronLeft size={16} />
                  Prev
                </button>
                <button
                  disabled={
                    page >= (loansPage?.total_pages ?? 1) || loansQuery.isFetching
                  }
                  onClick={() =>
                    setPage((current) =>
                      Math.min(current + 1, loansPage?.total_pages ?? current)
                    )
                  }
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
            <ActionError error={callMutation.error ?? markPaidMutation.error} />
          </Panel>
        </div>
      </section>
      {selectedLoan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6 backdrop-blur-sm">
          <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div>
                <div className="flex items-center gap-2 text-lg font-semibold text-slate-950">
                  <History size={19} />
                  Loan detail
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  Call history, transcript, and repayment commitment.
                </p>
              </div>
              <button
                onClick={() => setSelectedLoanId(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50"
                aria-label="Close loan detail"
              >
                <X size={17} />
              </button>
            </div>
            <div className="grid min-h-0 gap-4 overflow-auto p-5 lg:grid-cols-[300px_1fr]">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-lg font-semibold text-slate-950">
                  {selectedLoan.name}
                </div>
                <div className="mt-1 text-sm text-slate-600">
                  {selectedLoan.phone}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <DetailItem
                    label="Amount"
                    value={formatCurrency(selectedLoan.loan_amount)}
                  />
                  <DetailItem
                    label="Due date"
                    value={formatDate(selectedLoan.due_date)}
                  />
                  <DetailItem
                    label="Retry"
                    value={`${selectedLoan.retry_count}/${selectedLoan.max_retries}`}
                  />
                  <DetailItem
                    label="Commitment"
                    value={formatDate(selectedLoan.last_commitment_date)}
                  />
                </div>
              </div>
              <div className="min-h-0 space-y-3 overflow-auto pr-1">
                {callsQuery.isLoading ? (
                  <EmptyState label="Loading call history..." />
                ) : (callsQuery.data ?? []).length === 0 ? (
                  <EmptyState label="No webhook call history yet." />
                ) : (
                  callsQuery.data?.map((call) => (
                    <div
                      key={call.id}
                      className="rounded-xl border border-slate-200 bg-white p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${statusClass(
                              call.outcome
                            )}`}
                          >
                            {call.outcome ?? call.status ?? "received"}
                          </span>
                          <span className="text-xs text-slate-500">
                            {formatDateTime(call.created_at)}
                          </span>
                        </div>
                        <span className="text-xs font-medium text-slate-500">
                          {call.duration
                            ? `${Math.round(call.duration)} sec`
                            : "No duration"}
                        </span>
                      </div>
                      <div className="mt-3 max-h-56 overflow-auto rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">
                        {call.transcript ?? "Transcript not available yet."}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </main>
  );
}

function MetricCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
        {icon}
      </div>
      <div className="mt-4 text-2xl font-semibold tracking-tight text-slate-950">
        {value}
      </div>
      <div className="mt-1 text-sm text-slate-500">{label}</div>
    </div>
  );
}

function Panel({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-950">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
          {icon}
        </span>
        {title}
      </div>
      {children}
    </section>
  );
}

function TextInput({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-slate-500 focus:ring-4 focus:ring-slate-100"
      />
    </label>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className="mt-1 font-medium text-slate-900">{value}</div>
    </div>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="flex min-h-28 items-center justify-center gap-2 border-t border-slate-100 px-4 py-8 text-sm text-slate-500">
      <AlertCircle size={17} />
      {label}
    </div>
  );
}

function ActionError({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : "Something went wrong";
  return (
    <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
      <XCircle size={17} className="mt-0.5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-6 right-6 z-[200] flex w-80 flex-col gap-3">
      {toasts.map((toast) => {
        const isWarning = toast.variant === "warning";
        const isError = toast.variant === "error";
        const containerCls = isWarning
          ? "border-amber-200 bg-amber-50"
          : isError
          ? "border-rose-200 bg-rose-50"
          : "border-emerald-200 bg-emerald-50";
        const iconCls = isWarning
          ? "text-amber-500"
          : isError
          ? "text-rose-500"
          : "text-emerald-500";
        const titleCls = isWarning
          ? "text-amber-900"
          : isError
          ? "text-rose-900"
          : "text-emerald-900";
        const bodyCls = isWarning
          ? "text-amber-700"
          : isError
          ? "text-rose-700"
          : "text-emerald-700";
        return (
          <div
            key={toast.id}
            className={`flex items-start gap-3 rounded-xl border p-4 shadow-lg ${containerCls}`}
          >
            <span className={`mt-0.5 shrink-0 ${iconCls}`}>
              <AlertCircle size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-semibold ${titleCls}`}>{toast.title}</p>
              <p className={`mt-0.5 text-xs leading-5 ${bodyCls}`}>{toast.message}</p>
            </div>
            <button
              onClick={() => onDismiss(toast.id)}
              className={`shrink-0 rounded p-0.5 transition hover:bg-black/5 ${iconCls}`}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
