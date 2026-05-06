-- =========================
-- ENUMS
-- =========================

CREATE TYPE loan_status AS ENUM (
  'pending',
  'committed',
  'paid',
  'closed'
);

CREATE TYPE call_status AS ENUM (
  'initiated',
  'ringing',
  'in-progress',
  'call-disconnected',
  'completed',
  'failed'
);

CREATE TYPE call_outcome AS ENUM (
  'committed',
  'already_paid',
  'declined',
  'no_answer',
  'inconclusive'
);

-- =========================
-- Customers
-- =========================
CREATE TABLE customers (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_customers_phone ON customers(phone);
CREATE INDEX idx_customers_created_at ON customers(created_at);


-- =========================
-- Loans
-- =========================
CREATE TABLE loans (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    external_loan_ref TEXT,
    loan_amount NUMERIC(12,2) NOT NULL,
    due_date DATE,

    status loan_status NOT NULL DEFAULT 'pending',
    retry_count INT DEFAULT 0,
    max_retries INT DEFAULT 3,
    next_retry_at TIMESTAMP,
    last_called_at TIMESTAMP,

    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_loans_external_loan_ref
ON loans(external_loan_ref)
WHERE external_loan_ref IS NOT NULL;

CREATE INDEX idx_loans_customer_id ON loans(customer_id);
CREATE INDEX idx_loans_status ON loans(status);
CREATE INDEX idx_loans_due_date ON loans(due_date);
CREATE INDEX idx_loans_retry_due ON loans(next_retry_at);

CREATE INDEX idx_loans_customer_status 
ON loans(customer_id, status);


-- =========================
-- Calls
-- =========================
CREATE TABLE calls (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    call_id TEXT UNIQUE,

    customer_id UUID REFERENCES customers(id),
    loan_id UUID REFERENCES loans(id),

    status call_status,
    outcome call_outcome,

    is_active BOOLEAN DEFAULT TRUE,
    retry_count INT DEFAULT 0,
    last_called_at TIMESTAMP,

    commitment_date DATE,
    transcript TEXT,
    duration INTEGER,

    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_calls_call_id ON calls(call_id);

CREATE INDEX idx_calls_customer_id ON calls(customer_id);
CREATE INDEX idx_calls_loan_id ON calls(loan_id);

CREATE INDEX idx_calls_status ON calls(status);
CREATE INDEX idx_calls_outcome ON calls(outcome);

CREATE INDEX idx_calls_active ON calls(is_active);
CREATE INDEX idx_calls_retry_count ON calls(retry_count);

CREATE INDEX idx_calls_created_at ON calls(created_at);

CREATE INDEX idx_calls_loan_status 
ON calls(loan_id, status);
