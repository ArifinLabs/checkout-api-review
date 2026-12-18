CREATE TABLE idempotency_keys (
  merchant_id     uuid NOT NULL REFERENCES merchants (id),
  key             text NOT NULL,
  request_method  text NOT NULL,
  request_path    text NOT NULL,
  request_hash    text NOT NULL,
  response_code   integer,
  response_body   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, key)
);
