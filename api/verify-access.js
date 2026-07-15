/**
 * Retired payment-gate endpoint.
 *
 * Solyvra has no paid tier before the product earns revenue. The old endpoint
 * accepted unsigned base64 tokens and must never be reused for authentication.
 * Team authentication is handled by Supabase Auth + RLS when explicitly
 * configured; local mode needs no account.
 */
export default function handler(_req, res) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(410).json({
        error: 'gone',
        code: 'PAYMENT_GATE_RETIRED',
        message: 'Solyvra has no paid access gate. Use the free workspace.'
    });
}
