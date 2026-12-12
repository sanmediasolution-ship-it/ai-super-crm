import Razorpay from 'razorpay';
import { config, razorpayConfigured } from '../config.js';
import { ApiError } from '../utils/errors.js';
import { hmacSha256Hex, safeEqualHex } from '../utils/crypto.js';

let client: Razorpay | null = null;
function getClient() {
  if (!razorpayConfigured()) {
    throw new ApiError(503, 'integration_not_configured', 'Online payments are awaiting configuration. Please contact support.');
  }
  client ??= new Razorpay({ key_id: config.RAZORPAY_KEY_ID!, key_secret: config.RAZORPAY_KEY_SECRET! });
  return client;
}

/** Thin seam so tests can stub the network call. */
export const razorpayGateway = {
  async createOrder(input: { amountPaise: number; currency: string; receipt: string; notes?: Record<string, string> }) {
    const order = await getClient().orders.create({
      amount: input.amountPaise, currency: input.currency, receipt: input.receipt, notes: input.notes,
    });
    return { id: order.id as string, amount: Number(order.amount), currency: order.currency as string };
  },
};

/** Checkout success signature: HMAC_SHA256(order_id|payment_id, key_secret) */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string) {
  if (!config.RAZORPAY_KEY_SECRET) throw new ApiError(503, 'integration_not_configured', 'Online payments are awaiting configuration.');
  return safeEqualHex(hmacSha256Hex(config.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`), signature);
}

/** Webhook signature: HMAC_SHA256(raw_body, webhook_secret) */
export function verifyWebhookSignature(rawBody: Buffer, signature: string | undefined) {
  if (!config.RAZORPAY_WEBHOOK_SECRET || !signature) return false;
  return safeEqualHex(hmacSha256Hex(config.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);
}
