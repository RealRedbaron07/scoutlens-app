/**
 * Retired transfer-rumour scraper.
 *
 * Recruitment-room discussion is a core workflow; republishing third-party RSS
 * as a pseudo-live data feed is not. Link to an authorized source instead.
 */
export default function handler(_req, res) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(410).json({
        error: 'gone',
        code: 'RUMOUR_SCRAPER_RETIRED',
        message: 'This unsupported legacy endpoint has been removed.'
    });
}
