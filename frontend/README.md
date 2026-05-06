# FinCare Loan Recovery — Frontend

> Next.js 16 operator dashboard for managing loan recovery operations. Displays borrower data, triggers Bolna Voice AI calls, tracks call outcomes in real-time, and provides a CSV bulk-import workflow.

---

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Features](#features)
  - [Dashboard Metrics](#dashboard-metrics)
  - [Loan Queue Table](#loan-queue-table)
  - [Single Loan Creation](#single-loan-creation)
  - [CSV Bulk Upload](#csv-bulk-upload)
  - [Call Triggering](#call-triggering)
  - [Mark as Paid](#mark-as-paid)
  - [Call History Modal](#call-history-modal)
  - [Toast Notifications](#toast-notifications)
- [API Integration](#api-integration)
- [Concurrency & Duplicate-Call Prevention](#concurrency--duplicate-call-prevention)
- [Use Cases](#use-cases)
- [Future Improvements](#future-improvements)

---

## Overview

This is the operator-facing dashboard for the FinCare Loan Recovery system. It connects to the FastAPI backend and provides a single-page interface for the full loan recovery workflow:

```
Upload borrowers → View loan queue → Trigger AI calls → Monitor outcomes → Mark as paid
```

The dashboard is designed for **loan recovery operators** at fintech companies or NBFCs who need to manage outbound collection calls powered by Bolna Voice AI.

---

## Tech Stack

| Layer          | Technology                                        |
|---------------|---------------------------------------------------|
| Framework     | **Next.js 16** (App Router, React 19)             |
| Language      | **TypeScript**                                     |
| State/Data    | **TanStack React Query v5** (server state)        |
| Styling       | **Tailwind CSS v4**                                |
| Icons         | **Lucide React**                                   |
| Build         | **Turbopack** (Next.js default)                    |

---

## Project Structure

```
frontend/
├── app/
│   ├── layout.tsx          # Root layout, metadata, font config
│   ├── providers.tsx       # React Query client provider
│   ├── globals.css         # Tailwind imports, CSS variables, theme
│   ├── page.tsx            # Main dashboard (single-page app)
│   └── favicon.ico
│
├── package.json
├── tsconfig.json
├── next.config.ts
├── postcss.config.mjs
└── eslint.config.mjs
```

The entire application is a single page (`page.tsx`) following a lean, monolithic component approach — all state, mutations, and UI live in one file for fast iteration speed.

---

## Getting Started

### Prerequisites

- Node.js 18+
- Backend running on `http://localhost:8000`

### Installation

```bash
cd frontend

npm install
```

### Run

```bash
npm run dev
```

Opens at [http://localhost:3000](http://localhost:3000).

### Environment Variables

| Variable                     | Default                    | Description            |
|-----------------------------|----------------------------|------------------------|
| `NEXT_PUBLIC_API_BASE_URL`  | `http://localhost:8000`    | Backend API base URL   |

---

## Features

### Dashboard Metrics

Six real-time metric cards at the top of the page:

| Metric         | Source Field                | Description                              |
|---------------|----------------------------|------------------------------------------|
| Total Loans    | `total_loans`              | All loans in the system                  |
| Pending        | `pending_loans`            | Loans awaiting first call                |
| Committed      | `committed_loans`          | Customer promised to pay                 |
| Paid           | `paid_loans`               | Successfully recovered                   |
| Retry Due      | `retry_due_loans`          | Loans eligible for immediate retry       |
| Recovered      | `total_recovered_amount`   | Sum of all paid loan amounts (INR)       |

### Loan Queue Table

The main data table with the following features:

- **Search:** ILIKE search across customer name, phone, and external loan reference
- **Status filter:** Dropdown to filter by `pending`, `committed`, `paid`, `closed`
- **Retry filter:** Show only retry-due or not-due loans
- **Callable filter:** Checkbox to show only loans eligible for a call
- **Pagination:** Server-side, 8 loans per page
- **Columns:** Borrower info, amount, status badge, retry count, last call outcome, action buttons

### Single Loan Creation

Form in the left sidebar to create a single customer + loan:

| Field              | Type     | Required | Validation                     |
|-------------------|----------|----------|--------------------------------|
| Customer name      | text     | ✅       | min 1 character                |
| Phone              | text     | ✅       | min 10 characters, E.164       |
| Loan amount        | number   | ✅       | > 0                            |
| Due date           | date     | ✅       | ISO 8601                       |
| External loan ref  | text     | ❌       | Optional identifier            |

### CSV Bulk Upload

Drag-and-drop or file picker for CSV import:

- **Preview:** Shows first 5 rows before uploading
- **Required columns:** `name`, `phone`, `loan_amount`, `due_date`
- **Optional column:** `external_loan_ref`
- **Result display:** Shows imported count and per-row errors inline

### Call Triggering

Each loan row has a **Call** button that:

1. Checks frontend eligibility (verified phone number, not paid/closed, retries not exhausted, retry window elapsed)
2. Sends `POST /api/loans/{loan_id}/call` to the backend
3. Shows real-time button state: `Call` → `Calling…` → `Call` (or error)
4. Warns via toast if:
   - A call is already in-flight for this loan
   - An active Bolna call is currently in progress (status = `initiated`, `ringing`, or `in-progress`)

### Mark as Paid

Each non-paid loan has a **Paid** button that:

1. Sends `PATCH /api/loans/{loan_id}/mark-paid`
2. Updates dashboard metrics and loan list on success
3. Prevents double-clicks with per-loan in-flight tracking

### Call History Modal

Clicking a borrower's name or **History** button opens a detail modal showing:

- Customer info (name, phone, loan amount, due date)
- Retry count / max retries
- Last commitment date
- Full call history with:
  - Outcome badge (color-coded)
  - Call duration
  - Full transcript text
  - Timestamp

### Toast Notifications

Non-intrusive warning/error/success toasts in the bottom-right corner:

- Auto-dismiss after 4.5 seconds
- Manual dismiss via close button
- Three variants: `warning` (amber), `error` (rose), `success` (emerald)

---

## API Integration

All API calls go through a central `apiRequest<T>()` helper that:

- Prepends `NEXT_PUBLIC_API_BASE_URL` to paths
- Parses JSON responses with proper typing
- Extracts `detail` from FastAPI error responses
- Throws typed `Error` instances for React Query's error handling

### Endpoints Used

| Endpoint                          | Method  | React Query Key             | Used For                     |
|----------------------------------|---------|-------------------------------|------------------------------|
| `/api/dashboard/summary`         | GET     | `["dashboard-summary"]`       | Metric cards                 |
| `/api/loans?...`                 | GET     | `["loans", queryParams]`      | Loan queue table             |
| `/api/loans/{id}/calls`          | GET     | `["loan-calls", loanId]`      | Call history modal           |
| `/api/customers`                 | POST    | Mutation                      | Single loan creation         |
| `/api/loans/upload`              | POST    | Mutation                      | CSV bulk upload              |
| `/api/loans/{id}/call`           | POST    | Mutation                      | Trigger Bolna call           |
| `/api/loans/{id}/mark-paid`      | PATCH   | Mutation                      | Mark loan as paid            |

### Cache Invalidation

After any mutation (create, upload, call, mark-paid), the following queries are invalidated:

- `["dashboard-summary"]` — refreshes metric cards
- `["loans"]` — refreshes the loan table (all pages)
- `["loan-calls", selectedLoanId]` — refreshes call history if a loan detail is open

---

## Concurrency & Duplicate-Call Prevention

The frontend implements **three layers of protection** against accidental duplicate calls:

### Layer 1: Per-Loan In-Flight Tracking

```typescript
const [callingLoanIds, setCallingLoanIds] = useState<Set<string>>(new Set());
```

A `Set<string>` tracks which loan IDs currently have an API call in-flight. If a user clicks "Call" while the API request is pending, the mutation is rejected immediately.

### Layer 2: Active Call Detection

Before triggering a call, the frontend checks `loan.last_call_status`:

```typescript
const isInProgress = ["in-progress", "initiated", "ringing"].includes(
  (loan.last_call_status ?? "").toLowerCase()
);
```

If a Bolna call is already active, the button shows "In Progress" with an amber warning style, and clicking it shows an explanatory toast instead of firing the API.

### Layer 3: Eligibility Pre-Check

The `getCallBlockReason()` function checks:
- Phone is in the verified trial numbers list
- Loan status is not `paid` or `closed`
- `retry_count < max_retries`
- `next_retry_at` has not been reached yet

If any check fails, the button is **hard-disabled** with a tooltip explaining why.

### Layer 4: Backend Cooldown (30s)

Even if all frontend guards are bypassed (e.g., via API client), the backend enforces a 30-second idempotency cooldown per loan, returning `409 Conflict`.

---

## Use Cases

### 1. Daily Operator Workflow

```
Operator logs in → Reviews retry-due loans → Triggers calls → Monitors outcomes → Marks paid
```

1. Open the dashboard → metric cards show today's pipeline
2. Filter by "Callable" to see actionable loans
3. Click **Call** on each loan to trigger Bolna Voice AI
4. Wait for call completion → webhook updates status automatically
5. Review transcripts in the History modal
6. Manually mark loans as **Paid** after bank confirmation

### 2. Bulk Borrower Onboarding

```
Finance team exports overdue list → Uploads CSV → System creates all records
```

1. Export a CSV from the lending system with columns: `name`, `phone`, `loan_amount`, `due_date`
2. Upload via the CSV panel → preview first 5 rows
3. Click **Upload loans** → system creates customers and loans
4. Handle any per-row errors (duplicate refs, invalid dates) shown inline

### 3. Retry Management

```
System auto-schedules retries → Operator reviews retry queue → Triggers re-calls
```

1. After a failed/declined/inconclusive call, the backend schedules a retry in 24 hours
2. When `next_retry_at` elapses, the loan appears in the "Retry Due" metric and is filterable
3. Operator uses "Retry Due" filter to see all re-callable loans
4. Triggers calls for the retry batch

### 4. Commitment Tracking

```
AI call → Customer commits to date → System records commitment → Operator follows up
```

1. Bolna AI call detects "I will pay by next week" in transcript
2. Webhook processes commitment → loan status changes to `committed`
3. Commitment date appears in the History modal
4. If customer doesn't pay by the date, the system schedules a follow-up retry

---

## Future Improvements

### 🔄 Auto-Call for High-Retry Loans

When `retry_count > 1`, the system should automatically trigger Bolna calls without operator intervention. The frontend would show these loans with an "Auto-calling" badge and disable manual trigger.

### 📬 Real-Time Webhook Push

Replace polling-based query invalidation with **WebSocket or SSE** for instant UI updates when Bolna sends a webhook:
- Call status changes should reflect in the table within 1 second
- Toast notifications when a call completes or a customer commits
- Eliminates the need for manual "Refresh" button clicks

### 📊 Analytics Dashboard

- **Call funnel:** initiated → completed → committed → paid conversion rates
- **Recovery trends:** daily/weekly recovered amounts chart
- **Retry effectiveness:** success rate by retry attempt number
- **Heatmaps:** best time-of-day to call for higher answer rates

### 🔐 Authentication

- Login page with email/password or SSO
- Session management with secure httpOnly cookies
- Role-based UI (admin sees all, operator sees assigned loans)

### 📱 Mobile Responsive

- Current layout is optimized for desktop (min 980px table width)
- Add responsive breakpoints for tablet and mobile
- Card-based loan view for small screens

### 🎨 Dark Mode

- Toggle between light/dark themes
- Persist preference in localStorage
- Auto-detect system preference via `prefers-color-scheme`

### 📥 Export & Reporting

- Download loan queue as CSV/Excel with current filters applied
- Print-friendly call history reports per customer
- Scheduled email reports for management

### ⚡ Performance

- Virtual scrolling for large loan lists (1000+ rows)
- Optimistic UI updates for mark-paid and call actions
- Prefetch next page of loans on hover
- Service worker caching for offline dashboard viewing

### 🧪 Testing

- Component tests with React Testing Library
- E2E tests with Playwright for critical flows (upload → call → mark paid)
- Visual regression tests for UI consistency

### 🔔 Notification Center

- In-app notification panel for completed calls, commitments, and retries
- Browser push notifications for high-priority events
- Configurable notification preferences per operator

### 📋 Webhook Queue Dashboard

- Add a secondary view showing raw webhook events for debugging
- Display processing status, retry attempts, and failure reasons
- Allow manual replay of failed webhooks from the UI
