-- KeyBloom license keys are stored only as SHA-256 hashes of random 160-bit keys.
CREATE TABLE IF NOT EXISTS licenses (
  key_hash TEXT PRIMARY KEY NOT NULL,
  issued_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  device_hash TEXT
);

-- The server, not the user's clock, controls the 30-day trial per computer.
CREATE TABLE IF NOT EXISTS trials (
  device_hash TEXT PRIMARY KEY NOT NULL,
  started_at INTEGER NOT NULL
);
