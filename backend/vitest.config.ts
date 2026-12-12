import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node', fileParallelism: false, testTimeout: 30000, hookTimeout: 60000,
    globalSetup: ['tests/globalSetup.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://aisupercrm_app:devpass@localhost:5432/aisupercrm_test',
      SYSTEM_DATABASE_URL: 'postgres://aisupercrm_system:devpass@localhost:5432/aisupercrm_test',
      MIGRATION_DATABASE_URL: 'postgres://aisupercrm_owner:devpass@localhost:5432/aisupercrm_test',
      JWT_SECRET: 'test-jwt-secret-test-jwt-secret-1234567890',
      ADMIN_JWT_SECRET: 'test-admin-secret-test-admin-secret-12345',
      BCRYPT_COST: '4', REDIS_URL: '',
      RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: 'test_key_secret', RAZORPAY_WEBHOOK_SECRET: 'test_webhook_secret',
      INTEGRATION_ENCRYPTION_KEY: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
      META_APP_SECRET: 'test_meta_secret', META_WEBHOOK_VERIFY_TOKEN: 'test_verify_token',
      GOOGLE_CLIENT_ID: 'test-google-id', GOOGLE_CLIENT_SECRET: 'test-google-secret', GOOGLE_REDIRECT_URI: 'http://localhost:4000/api/integrations/google/callback',
      ANTHROPIC_API_KEY: 'sk-ant-test', AI_BASE_URL: 'https://api.anthropic.com', AI_DAILY_LIMIT: '30',
      APP_URL: 'http://localhost:5173', SUPER_ADMIN_NOTIFY_EMAIL: 'owner@platform.test',
    },
  },
});
