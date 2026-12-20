process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || "postgresql://ss:ss@localhost:5432/supplysphere_test";
process.env.JWT_ACCESS_SECRET ||= "test-secret-test-secret-123456";
process.env.SUPPLIER_WEBHOOK_SECRET ||= "test-webhook-secret";
process.env.RATE_LIMIT_MAX = "100000";
delete process.env.REDIS_URL;
export {};
