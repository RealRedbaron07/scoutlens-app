import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import verifyAccess from '../api/verify-access.js';
import players from '../api/players.js';
import rumors from '../api/rumors.js';

function response() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        setHeader(name, value) { this.headers[name] = value; },
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
    };
}

describe('retired legacy attack surface', () => {
    [
        ['payment gate', verifyAccess, 'PAYMENT_GATE_RETIRED'],
        ['unlicensed player feed', players, 'UNLICENSED_FEED_RETIRED'],
        ['rumour scraper', rumors, 'RUMOUR_SCRAPER_RETIRED']
    ].forEach(([name, handler, code]) => {
        it(`${name} returns a non-cacheable 410`, () => {
            const res = response();
            handler({ method: 'GET', headers: {} }, res);
            assert.equal(res.statusCode, 410);
            assert.equal(res.headers['Cache-Control'], 'no-store');
            assert.equal(res.body.code, code);
            assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
        });
    });
});

describe('collaboration security posture', () => {
    const sql = fs.readFileSync('supabase/migrations/001_collaboration.sql', 'utf8');
    const app = fs.readFileSync('app.js', 'utf8');
    const config = fs.readFileSync('config.js', 'utf8');
    const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    const serviceWorker = fs.readFileSync('sw.js', 'utf8');

    it('enables RLS on every remotely shared product table', () => {
        [
            'profiles', 'organizations', 'organization_members', 'recruitment_rooms',
            'player_pipeline', 'discussion_messages', 'activity_events', 'organization_invites'
        ].forEach(table => assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i')));
    });

    it('uses organization membership checks and server-owned actor fields', () => {
        assert.match(sql, /create or replace function public\.is_org_member/i);
        assert.match(sql, /new\.updated_by = auth\.uid\(\)/i);
        assert.match(sql, /new\.author_id = auth\.uid\(\)/i);
        assert.match(sql, /Invite is invalid, expired, or already used/i);
    });

    it('keeps browser configuration public-only and empty by default', () => {
        assert.match(config, /supabasePublishableKey:\s*''/);
        assert.doesNotMatch(config, /serviceRole\s*:|service_role\s*:/i);
        assert.doesNotMatch(config, /FOOTBALL_DATA_KEY\s*:|providerSecret\s*:/i);
    });

    it('escapes team-authored content before inserting it into rendered HTML', () => {
        assert.match(app, /Utils\.escape\(comment\.body\)/);
        assert.match(app, /Utils\.escape\(item\.detail/);
        assert.match(app, /Utils\.escape\(room\.brief/);
    });

    it('limits CSP network access and never caches API responses', () => {
        const csp = vercel.headers[0].headers.find(header => header.key === 'Content-Security-Policy').value;
        assert.match(csp, /connect-src 'self' https:\/\/\*\.supabase\.co wss:\/\/\*\.supabase\.co/);
        assert.match(csp, /frame-src 'none'/);
        assert.match(serviceWorker, /request\.url\.includes\('\/api\/'\)/);
        assert.match(serviceWorker, /event\.respondWith\(fetch\(request\)\)/);
    });
});
