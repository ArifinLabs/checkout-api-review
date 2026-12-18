CREATE TABLE merchants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  api_key     text NOT NULL UNIQUE,
  balance     numeric(14, 2) NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id  uuid NOT NULL REFERENCES merchants (id),
  email        text NOT NULL,
  name         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE charges (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id         uuid NOT NULL REFERENCES merchants (id),
  customer_id         uuid NOT NULL REFERENCES customers (id),
  amount              numeric(14, 2) NOT NULL,
  currency            text NOT NULL DEFAULT 'usd',
  status              text NOT NULL DEFAULT 'pending',
  provider_charge_id  text UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refunds (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charge_id           uuid NOT NULL REFERENCES charges (id),
  merchant_id         uuid NOT NULL REFERENCES merchants (id),
  amount              numeric(14, 2) NOT NULL,
  status              text NOT NULL,
  provider_refund_id  text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX charges_merchant_id_idx ON charges (merchant_id);
CREATE INDEX customers_merchant_id_idx ON customers (merchant_id);
CREATE INDEX refunds_charge_id_idx ON refunds (charge_id);
