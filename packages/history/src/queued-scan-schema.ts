export const QUEUED_SCANS_SCHEMA: readonly string[] = [
  `CREATE TABLE queued_scans (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id TEXT NOT NULL UNIQUE,
    enqueued_at INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued','started','cancelled','failed')),
    request_json TEXT,
    scan_id TEXT UNIQUE,
    error_code TEXT CHECK (error_code IN ('deadline-past','queue-request-invalid','preflight-failed')),
    CHECK ((state = 'queued' AND request_json IS NOT NULL) OR
           (state != 'queued' AND request_json IS NULL))
  )`,
];
