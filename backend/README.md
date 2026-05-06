# FinCare Loan Recovery — Backend

> FastAPI service that powers automated Voice AI loan recovery calls via [Bolna](https://bolna.ai), processes webhook callbacks, classifies call outcomes using NLP, and manages a retry-driven collection pipeline.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Database Schema](#database-schema)
- [API Reference](#api-reference)
  - [Health Check](#1-health-check)
  - [Create Customer + Loan](#2-create-customer--loan)
  - [Upload Borrower CSV](#3-upload-borrower-csv)
  - [List Loans](#4-list-loans)
  - [Trigger Call (by customer + loan)](#5-trigger-call-by-customer--loan)
  - [Trigger Call (by loan)](#6-trigger-call-by-loan)
  - [Mark Loan as Paid](#7-mark-loan-as-paid)
  - [Get Call History](#8-get-call-history-for-a-loan)
  - [Dashboard Summary](#9-dashboard-summary)
  - [Webhook (Bolna Callback)](#10-webhook-bolna-callback)
- [Webhook Processing Pipeline](#webhook-processing-pipeline)
- [Transcript Classification (NLP)](#transcript-classification-nlp)
- [Idempotency & Concurrency Guards](#idempotency--concurrency-guards)
- [Retry Scheduling](#retry-scheduling)
- [Future Improvements](#future-improvements)

---

## Architecture Overview

```
┌─────────────┐        ┌───────────────┐        ┌────────────┐
│  Frontend    │───────▶│  FastAPI       │───────▶│  Bolna AI  │
│  (Next.js)   │  REST  │  Backend      │  HTTP  │  Voice API │
└─────────────┘        └───────┬───────┘        └─────┬──────┘
                               │                      │
                               │ asyncpg              │ Webhook POST
                               ▼                      ▼
                        ┌─────────────┐        ┌───────────────┐
                        │  PostgreSQL  │◀───────│  /api/webhook │
                        │  (Neon)      │        │  (callback)   │
                        └─────────────┘        └───────────────┘
```

**Flow:**
1. Operator uploads borrowers (CSV or single form) → stored in `customers` + `loans`
2. Operator triggers a Bolna Voice AI call for a loan
3. Bolna calls the customer, streams status updates via webhook
4. Backend classifies the call transcript → updates loan status
5. If outcome is negative/inconclusive → auto-schedules a retry

---

## Tech Stack

| Layer        | Technology                                           |
|-------------|------------------------------------------------------|
| Framework   | **FastAPI** (async, Python 3.11+)                    |
| Database    | **PostgreSQL** via Neon (serverless pooler)           |
| DB Driver   | **asyncpg** with connection pooling                   |
| Migrations  | Custom SQL-file runner (sequential, idempotent)       |
| Voice AI    | **Bolna API** (agent-based outbound calling)          |
| HTTP Client | **httpx** (async)                                     |
| Validation  | **Pydantic v2** + pydantic-settings                   |
| NLP         | Regex-based transcript classifier                     |

---

## Project Structure

```
backend/
├── .env                          # Environment variables (not committed)
├── app/
│   ├── main.py                   # FastAPI app, lifespan, CORS, router mounts
│   ├── config.py                 # Pydantic settings (env → typed config)
│   ├── db.py                     # asyncpg pool manager + connection context
│   ├── migrate.py                # Auto-run SQL migrations on startup
│   │
│   ├── constants/
│   │   ├── enums.py              # LOAN_STATUS, CALL_STATUS, CALL_OUTCOME
│   │   └── priority.py           # Call state-machine priority ordering
│   │
│   ├── schema/
│   │   ├── customer_schema.py    # CreateCustomerRequest, TriggerCallRequest
│   │   └── loan_schema.py        # MarkPaidRequest
│   │
│   ├── routers/
│   │   ├── call.py               # POST /api/call
│   │   ├── customer.py           # POST /api/customers
│   │   ├── loan.py               # CRUD + actions on loans
│   │   ├── dashboard.py          # GET /api/dashboard/summary
│   │   └── webhook.py            # POST /api/webhook (Bolna callbacks)
│   │
│   ├── services/
│   │   ├── call_service.py       # Bolna API invocation + eligibility checks
│   │   ├── customer_service.py   # Customer + loan creation (single entry)
│   │   ├── loan_service.py       # CSV upload, list, mark paid, dashboard
│   │   └── webhook_service.py    # Webhook handler, transcript NLP, outcomes
│   │
│   ├── repository/
│   │   ├── call_repository.py    # calls table queries
│   │   ├── customer_repository.py# customers table queries (upsert by phone)
│   │   └── loan_repository.py    # loans table queries, filters, dashboard
│   │
│   └── migrations/
│       ├── 001_init.sql           # Schema: enums, customers, loans, calls
│       ├── 002_make_loan_due_date_nullable.sql
│       ├── 003_loan_recovery_controls.sql  # retry_count, max_retries, etc.
│       └── 004_updated_at_customers.sql
```

---

## Getting Started

### Prerequisites

- Python 3.11+
- PostgreSQL 15+ (or a Neon account)

### Installation

```bash
cd backend

# Create virtual environment
python -m venv .venv

# Activate (Windows)
.venv\Scripts\activate

# Install dependencies
pip install fastapi uvicorn asyncpg httpx pydantic-settings

# Copy env template and fill in values
cp .env.example .env
```

### Run

```bash
uvicorn app.main:app --reload --port 8000
```

Migrations run automatically on startup via the lifespan hook.

---

## Environment Variables

| Variable                | Description                                      | Example                                |
|------------------------|--------------------------------------------------|----------------------------------------|
| `DB_HOST`              | PostgreSQL host                                   | `ep-xxx.neon.tech`                     |
| `DB_PORT`              | PostgreSQL port                                   | `5432`                                 |
| `DB_NAME`              | Database name                                     | `bolna`                                |
| `DB_USER`              | Database user                                     | `neondb_owner`                         |
| `DB_PASSWORD`          | Database password                                 | `npg_xxx`                              |
| `DB_POOL_MIN_SIZE`     | Minimum pool connections                          | `1`                                    |
| `DB_POOL_MAX_SIZE`     | Maximum pool connections                          | `10`                                   |
| `BOLNA_API_KEY`        | Bolna API bearer token                            | `bn-xxxxx`                             |
| `BOLNA_AGENT_ID`       | Bolna agent ID for outbound calls                 | `ea783bde-...`                         |
| `BOLNA_BASE_URL`       | Bolna call API endpoint                           | `https://api.bolna.ai/call`            |
| `BOLNA_FROM_NUMBER`    | Outbound caller ID                                | `+10123456789`                         |
| `BOLNA_VERIFIED_NUMBERS` | Comma-separated list of trial-verified phones  | `+916289715257,+919163730056`          |

---

## Database Schema

### `customers`

| Column       | Type          | Notes                    |
|-------------|---------------|--------------------------|
| `id`        | UUID (v7)     | Primary key              |
| `name`      | TEXT          | Customer full name       |
| `phone`     | TEXT (UNIQUE) | E.164 format             |
| `created_at`| TIMESTAMP     | Auto-set                 |
| `updated_at`| TIMESTAMP     | Auto-set                 |

### `loans`

| Column              | Type          | Notes                              |
|--------------------|---------------|------------------------------------|
| `id`               | UUID (v7)     | Primary key                        |
| `customer_id`      | UUID (FK)     | References `customers(id)`         |
| `external_loan_ref`| TEXT          | Optional external system reference |
| `loan_amount`      | NUMERIC(12,2) | Loan principal                     |
| `due_date`         | DATE          | Nullable                           |
| `status`           | ENUM          | `pending`, `committed`, `paid`, `closed` |
| `retry_count`      | INT           | Current retry attempts (default 0) |
| `max_retries`      | INT           | Maximum allowed retries (default 3)|
| `next_retry_at`    | TIMESTAMP     | When the next retry is eligible    |
| `last_called_at`   | TIMESTAMP     | Last Bolna call timestamp          |
| `created_at`       | TIMESTAMP     | Auto-set                           |
| `updated_at`       | TIMESTAMP     | Auto-set                           |

### `calls`

| Column            | Type       | Notes                                       |
|------------------|------------|---------------------------------------------|
| `id`             | UUID (v7)  | Primary key                                 |
| `call_id`        | TEXT       | Bolna-assigned call identifier (UNIQUE)     |
| `customer_id`    | UUID (FK)  | References `customers(id)`                  |
| `loan_id`        | UUID (FK)  | References `loans(id)`                      |
| `status`         | ENUM       | `initiated` → `ringing` → `in-progress` → `completed`/`failed`/`call-disconnected` |
| `outcome`        | ENUM       | `committed`, `already_paid`, `declined`, `no_answer`, `inconclusive` |
| `commitment_date`| DATE       | Date the customer committed to pay          |
| `transcript`     | TEXT       | Full call transcript                        |
| `duration`       | INTEGER    | Call duration in seconds                    |
| `is_active`      | BOOLEAN    | Whether call is currently active            |
| `created_at`     | TIMESTAMP  | Auto-set                                    |
| `updated_at`     | TIMESTAMP  | Auto-set                                    |

---

## API Reference

All endpoints are prefixed with `/api`.

---

### 1. Health Check

```
GET /health
```

**Response** `200 OK`
```json
{ "status": "ok" }
```

---

### 2. Create Customer + Loan

```
POST /api/customers
```

Creates a customer (or upserts by phone) and attaches a new loan.

**Request Body**
```json
{
  "name": "Chirantan Das",
  "phone": "+916289715257",
  "loan_amount": 150000,
  "due_date": "2026-06-15",
  "external_loan_ref": "LN-1001"       // optional
}
```

**Response** `200 OK`
```json
{
  "customer_id": "01966aba-...",
  "loan_id": "01966aba-..."
}
```

**Errors**
| Status | Condition                                     |
|--------|-----------------------------------------------|
| `409`  | Duplicate `external_loan_ref` already exists  |
| `422`  | Validation error (missing/invalid fields)     |

---

### 3. Upload Borrower CSV

```
POST /api/loans/upload
Content-Type: multipart/form-data
```

Bulk-import customers and loans from a CSV file. Each row creates a customer (upsert by phone) and a loan.

**Required CSV columns:** `name`, `phone`, `loan_amount`, `due_date`  
**Optional CSV column:** `external_loan_ref`

**Example CSV**
```csv
name,phone,loan_amount,due_date,external_loan_ref
Chirantan Das,+916289715257,150000,2026-06-15,LN-1001
Aniket Roy,+919163730056,85000,2026-07-01,LN-1002
```

**Response** `200 OK`
```json
{
  "imported_count": 2,
  "error_count": 0,
  "imported": [
    { "row": 2, "customer_id": "...", "loan_id": "...", "external_loan_ref": "LN-1001" },
    { "row": 3, "customer_id": "...", "loan_id": "...", "external_loan_ref": "LN-1002" }
  ],
  "errors": []
}
```

---

### 4. List Loans

```
GET /api/loans
```

Paginated loan listing with filters. Each loan is enriched with customer info and the latest call status/outcome.

**Query Parameters**

| Param          | Type   | Default | Description                                    |
|---------------|--------|---------|------------------------------------------------|
| `status`       | string | —       | Filter by loan status (`pending`, `committed`, `paid`, `closed`) |
| `retry_due`    | bool   | —       | `true` = only loans with `next_retry_at <= NOW()` |
| `search`       | string | —       | ILIKE search across name, phone, external ref  |
| `callable_only`| bool   | —       | `true` = exclude paid/closed + max retries reached |
| `page`         | int    | 1       | Page number (≥ 1)                              |
| `page_size`    | int    | 10      | Items per page (1–100)                         |

**Response** `200 OK`
```json
{
  "items": [
    {
      "id": "01966aba-...",
      "external_loan_ref": "LN-1001",
      "loan_amount": 150000.0,
      "due_date": "2026-06-15",
      "status": "pending",
      "retry_count": 1,
      "max_retries": 3,
      "next_retry_at": "2026-05-07T18:00:00",
      "last_called_at": "2026-05-06T18:00:00",
      "customer_id": "...",
      "name": "Chirantan Das",
      "phone": "+916289715257",
      "last_call_status": "completed",
      "last_call_outcome": "declined",
      "last_commitment_date": null
    }
  ],
  "page": 1,
  "page_size": 10,
  "total": 42,
  "total_pages": 5
}
```

---

### 5. Trigger Call (by customer + loan)

```
POST /api/call
```

Triggers a Bolna Voice AI call for a specific customer–loan pair.

**Request Body**
```json
{
  "customer_id": "01966aba-...",
  "loan_id": "01966aba-..."
}
```

**Bolna Payload Sent**
```json
{
  "agent_id": "<BOLNA_AGENT_ID>",
  "recipient_phone_number": "+916289715257",
  "user_data": {
    "customer_id": "01966aba-...",
    "loan_id": "01966aba-...",
    "name": "Chirantan Das",
    "loan_amount": "1.50 lakh",
    "due_date": "15 June 2026"
  },
  "agent_data": { "voice_id": "Zina" }
}
```

**Errors**
| Status | Condition                                    |
|--------|----------------------------------------------|
| `400`  | Loan is already paid/closed                  |
| `400`  | Max retry attempts reached                   |
| `400`  | Retry window not yet elapsed                 |
| `400`  | Phone number not in verified trial list      |
| `404`  | Customer or loan not found                   |
| `409`  | 30-second idempotency cooldown active        |

---

### 6. Trigger Call (by loan)

```
POST /api/loans/{loan_id}/call
```

Same as above, but resolves the customer automatically from the loan. Applies the same eligibility checks and idempotency guard.

**Response** `200 OK` — Bolna API response forwarded.

---

### 7. Mark Loan as Paid

```
PATCH /api/loans/{loan_id}/mark-paid
```

Manually marks a loan as paid. Clears `next_retry_at` to stop future retries.

**Request Body** (optional)
```json
{
  "payment_reference": "TXN-12345"    // optional, reserved for future use
}
```

**Response** `200 OK`
```json
{ "loan_id": "...", "status": "paid" }
```

**Errors**
| Status | Condition                   |
|--------|-----------------------------|
| `400`  | Loan is already marked paid |
| `404`  | Loan not found              |

---

### 8. Get Call History for a Loan

```
GET /api/loans/{loan_id}/calls
```

Returns all webhook-tracked calls for a loan, ordered by most recent first.

**Response** `200 OK`
```json
[
  {
    "id": "...",
    "call_id": "bolna-call-xxx",
    "status": "completed",
    "outcome": "committed",
    "commitment_date": "2026-06-10",
    "transcript": "Customer said they will pay by...",
    "duration": 45,
    "created_at": "2026-05-06T14:30:00"
  }
]
```

---

### 9. Dashboard Summary

```
GET /api/dashboard/summary
```

Aggregated metrics for the operator dashboard.

**Response** `200 OK`
```json
{
  "total_loans": 120,
  "pending_loans": 55,
  "committed_loans": 30,
  "paid_loans": 25,
  "retry_due_loans": 12,
  "max_retry_reached_loans": 8,
  "total_recovered_amount": 3750000.00
}
```

---

### 10. Webhook (Bolna Callback)

```
POST /api/webhook
```

Receives real-time call status updates from Bolna. **This endpoint should be registered as the webhook URL in your Bolna agent configuration.**

**Expected Payload Structure**
```json
{
  "id": "bolna-call-xxx",
  "status": "completed",
  "transcript": "Customer said they will pay by next week...",
  "conversation_duration": 45,
  "context_details": {
    "recipient_data": {
      "customer_id": "01966aba-...",
      "loan_id": "01966aba-..."
    }
  },
  "extracted_data": {
    "commitment_date": {
      "commitment_date": {
        "subjective": "2026-06-10"
      }
    }
  }
}
```

**Response** `200 OK` — always returns `"OK"` to acknowledge receipt.

---

## Webhook Processing Pipeline

The webhook handler processes Bolna callbacks through a strict pipeline:

```
Webhook received
    │
    ▼
┌─ Is call_id present? ──▶ NO → Log warning, return
│   YES
│   ▼
├─ Does call exist in DB? ──▶ NO → Insert new call record (if customer_id + loan_id present)
│   YES
│   ▼
├─ State priority check: is new status ≥ current?
│   NO → Ignore (prevents out-of-order webhook regression)
│   YES
│   ▼
├─ Update call record (status, transcript, duration)
│   ▼
├─ Is terminal status? (completed / call-disconnected / failed)
│   NO → Return
│   YES
│   ▼
├─ Run transcript NLP classifier → determine outcome
│   ▼
├─ Outcome routing:
│   ├─ committed   → loan.status = 'committed', set commitment_date
│   ├─ already_paid → loan.status = 'paid'
│   └─ declined / no_answer / inconclusive → schedule_retry(loan)
```

### Call State Machine (Priority Order)

```
initiated (1) → ringing (2) → in-progress (3) → completed/failed (5)
                                                   │
                                              call-disconnected (4)
```

Webhook updates are only applied if the new state's priority ≥ current state's priority. This prevents out-of-order webhook deliveries from regressing the call status.

---

## Transcript Classification (NLP)

The system uses regex-based pattern matching on the call transcript to classify outcomes:

| Outcome        | Trigger Patterns                                        | Loan Action        |
|---------------|--------------------------------------------------------|--------------------|
| `already_paid` | "already paid", "payment done", "just paid"            | Mark as `paid`     |
| `committed`    | "will pay", "pay soon", "i can pay", "i'll pay"        | Mark as `committed`|
| `declined`     | "can't pay", "won't pay", "no money", "unable to pay"  | Schedule retry     |
| `no_answer`    | No transcript at all                                    | Schedule retry     |
| `inconclusive` | Transcript exists but no pattern matched                | Schedule retry     |

**Priority:** `already_paid` > `committed` > `declined` > `inconclusive`

---

## Idempotency & Concurrency Guards

The system implements **multi-layered protection** against duplicate calls:

1. **Backend cooldown (30s):** After a call is triggered, the same loan cannot be called again for 30 seconds. Returns `409 Conflict`.

2. **Loan eligibility checks:** Before every call, the system validates:
   - Phone is in the verified trial numbers list
   - Loan is not already `paid` or `closed`
   - `retry_count < max_retries`
   - `next_retry_at` has elapsed (if set)

3. **Webhook state priority:** Out-of-order webhook deliveries are rejected if the incoming status has a lower priority than the current persisted status.

4. **Database-level:** Customer upsert uses `ON CONFLICT (phone) DO UPDATE` to prevent duplicate customer records.

---

## Retry Scheduling

When a call results in a negative or inconclusive outcome, the system automatically schedules a retry:

```sql
UPDATE loans
SET retry_count = retry_count + 1,
    next_retry_at = NOW() + INTERVAL '1 day',
    updated_at = NOW()
WHERE id = $1
  AND retry_count < max_retries
  AND status NOT IN ('paid', 'closed')
```

- **Default max retries:** 3 attempts per loan
- **Retry interval:** 24 hours between attempts
- **Guard:** Loans that are `paid` or `closed` are never retried
- **Guard:** Loans at `max_retries` are never retried

---

## Future Improvements

### 🔄 Automatic Call Scheduling After Retry Threshold

Currently, retries are scheduled but require **manual trigger** from the dashboard. The planned improvement:

- When `retry_count > 1` (i.e. the customer has already been called and failed more than once), the system should **automatically invoke the Bolna call API** without operator intervention
- Implementation: A background task runner (e.g. `APScheduler`, Celery Beat, or a simple `asyncio` loop) that polls `loans` every N minutes for rows where:
  ```sql
  next_retry_at <= NOW()
  AND retry_count > 1
  AND retry_count < max_retries
  AND status NOT IN ('paid', 'closed')
  ```
- This converts the system from **operator-assisted** to **fully autonomous** for repeat offenders

### 📬 Webhook Response Queue Management

Bolna webhook payloads can arrive in bursts (multiple concurrent status updates for the same call). Planned improvements:

- **In-memory queue (asyncio.Queue):** Buffer incoming webhooks and process them sequentially per `call_id` to eliminate race conditions
- **Dead-letter logging:** Failed webhook processing should be persisted to a `webhook_failures` table for manual review and replay
- **Deduplication:** Track processed webhook event IDs to handle Bolna's at-least-once delivery guarantee
- **Batch processing:** Group rapid-fire status updates (e.g. `initiated` → `ringing` → `in-progress` within 2 seconds) and only persist the highest-priority state

### 🔐 Authentication & Authorization

- API key or JWT-based auth for all endpoints
- Role-based access control (operator vs. admin vs. read-only)
- Webhook signature verification (HMAC) for Bolna callbacks

### 📊 Analytics & Reporting

- Call success rate trends over time
- Average recovery time per loan
- Agent performance metrics (if multiple Bolna agents)
- Export call logs and outcomes as CSV/Excel

### 🔔 Real-Time Notifications

- WebSocket/SSE push to the frontend when a webhook updates a loan status
- Slack/email alerts when a customer commits to pay or when max retries are exhausted

### 🧪 Testing

- Unit tests for transcript classifier edge cases
- Integration tests for webhook processing pipeline
- Load tests for concurrent webhook bursts

### ⚡ Performance

- Redis caching for dashboard summary (invalidate on loan status change)
- Batch Bolna API calls for bulk retry scheduling
- Database query optimization with materialized views for dashboard aggregates

### 🌐 Multi-Agent Support

- Support multiple Bolna agents with different voices/scripts
- A/B testing different call scripts per borrower segment
- Language-specific agents based on customer locale
