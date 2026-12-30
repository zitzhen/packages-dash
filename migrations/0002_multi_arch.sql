-- Add target architectures list (JSON array, e.g. '["amd64"]' or '["amd64","arm64"]')
-- to build_requests. One row still equals one quota unit even when building both arches.

ALTER TABLE build_requests
  ADD COLUMN architectures TEXT NOT NULL DEFAULT '["amd64"]';
