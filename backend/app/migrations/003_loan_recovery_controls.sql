ALTER TABLE loans
ADD COLUMN IF NOT EXISTS external_loan_ref TEXT,
ADD COLUMN IF NOT EXISTS retry_count INT DEFAULT 0,
ADD COLUMN IF NOT EXISTS max_retries INT DEFAULT 3,
ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMP,
ADD COLUMN IF NOT EXISTS last_called_at TIMESTAMP;

UPDATE loans SET retry_count = 0 WHERE retry_count IS NULL;
UPDATE loans SET max_retries = 3 WHERE max_retries IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_loans_external_loan_ref
ON loans(external_loan_ref)
WHERE external_loan_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loans_retry_due ON loans(next_retry_at);
