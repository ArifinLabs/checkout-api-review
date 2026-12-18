-- Store money as integer minor units (cents). Existing values are numeric(14,2),
-- so multiplying by 100 is exact.
ALTER TABLE merchants ALTER COLUMN balance TYPE bigint USING (balance * 100)::bigint;
ALTER TABLE merchants RENAME COLUMN balance TO balance_cents;

ALTER TABLE charges ALTER COLUMN amount TYPE bigint USING (amount * 100)::bigint;
ALTER TABLE charges RENAME COLUMN amount TO amount_cents;
ALTER TABLE charges ADD CONSTRAINT charges_amount_cents_positive CHECK (amount_cents > 0);

ALTER TABLE refunds ALTER COLUMN amount TYPE bigint USING (amount * 100)::bigint;
ALTER TABLE refunds RENAME COLUMN amount TO amount_cents;
ALTER TABLE refunds ADD CONSTRAINT refunds_amount_cents_positive CHECK (amount_cents > 0);
