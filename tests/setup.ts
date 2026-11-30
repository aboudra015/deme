import "dotenv/config";

// Les tests utilisent une base dédiée : TEST_DATABASE_URL, sinon DATABASE_URL suffixée « _test ».
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL?.replace(/\/([^/?]+)(\?|$)/, "/$1_test$2");
if (!url) throw new Error("Définissez TEST_DATABASE_URL (ou DATABASE_URL) pour lancer les tests");
process.env.DATABASE_URL = url;
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.MAIL_DRIVER = "memory";
// Tests hermétiques : jamais d'appel à un vrai Nafa Billing, même si .env le configure.
delete process.env.NAFA_API_URL;
delete process.env.NAFA_API_KEY;
delete process.env.NAFA_WEBHOOK_SECRET;
