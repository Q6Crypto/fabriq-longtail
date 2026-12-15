-- Run only in RanchLab's dedicated PostgreSQL database.
CREATE TABLE IF NOT EXISTS discovery_snapshot (
  id smallint PRIMARY KEY CHECK (id = 1),
  as_of bigint NOT NULL,
  payload text NOT NULL
);
