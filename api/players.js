/**
 * Retired legacy player-feed endpoint.
 *
 * It previously combined delayed scorer results with manually copied values,
 * exceeded serverless time limits, and described the result as live. Solyvra
 * now requires every provider adapter to document freshness and data rights.
 */
export default function handler(_req, res) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(410).json({
        error: 'gone',
        code: 'UNLICENSED_FEED_RETIRED',
        message: 'Use the bundled snapshot, rights-cleared CSV import, or an authorized provider adapter.'
    });
}
