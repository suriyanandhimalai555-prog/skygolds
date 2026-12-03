/**
 * Vitest global setup for backend integration tests.
 * Uses the DATABASE_URL env var (set to a test db in CI or locally).
 */

// Ensure env is loaded
process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-at-least-32-characters!!";
process.env.CSRF_SECRET = process.env.CSRF_SECRET ?? "test-csrf-secret-at-least-32-chars!";
process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-at-least-32-characters!";
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = "/tmp/goldsilver-test-uploads";
