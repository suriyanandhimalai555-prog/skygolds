import multer from "multer";

// Store uploaded files in memory. The service validates MIME, size, and
// dimensions before writing to S3. A conservative hard ceiling of 20 MB
// (the setting deposit.screenshot_max_bytes defaults to 10 MB) protects
// against oversized requests before the service check runs.
const HARD_LIMIT_BYTES = 20 * 1024 * 1024; // 20 MB

const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: { fileSize: HARD_LIMIT_BYTES },
});
