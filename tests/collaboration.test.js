import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

const source = fs.readFileSync('collaboration.js', 'utf8');

function createStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, String(value)); },
        removeItem(key) { values.delete(key); },
        snapshot() { return Object.fromEntries(values); }
    };
}

function createBroadcastBus() {
    const channels = new Map();
    return class MockBroadcastChannel {
        constructor(name) {
            this.name = name;
            this.listeners = new Set();
            if (!channels.has(name)) channels.set(name, new Set());
            channels.get(name).add(this);
        }

        addEventListener(type, listener) {
            if (type === 'message') this.listeners.add(listener);
        }

        postMessage(data) {
            channels.get(this.name).forEach(channel => {
                if (channel !== this) channel.listeners.forEach(listener => listener({ data }));
            });
        }

        close() {
            channels.get(this.name)?.delete(this);
        }
    };
}

function createTab(sharedStorage, BroadcastChannel) {
    const sessionStorage = createStorage();
    const documentListeners = new Map();
    const windowListeners = new Map();
    const document = {
        visibilityState: 'visible',
        addEventListener(type, listener) { documentListeners.set(type, listener); }
    };
    const context = {
        localStorage: sharedStorage,
        sessionStorage,
        BroadcastChannel,
        document,
        crypto: { randomUUID },
        Intl,
        Date,
        URL,
        URLSearchParams,
        Math,
        JSON,
        Promise,
        Error,
        Object,
        Array,
        String,
        Number,
        Boolean,
        RegExp,
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: callback => { callback(); return 1; },
        clearTimeout: () => {},
        location: { origin: 'http://localhost:8000', pathname: '/', search: '', href: 'http://localhost:8000/' },
        history: { replaceState() {} },
        addEventListener(type, listener) { windowListeners.set(type, listener); },
        SCORVIA_CONFIG: {},
        SOLYVRA_CONFIG: {}
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'collaboration.js' });
    return {
        api: context.SolyvraCollaboration,
        context,
        setVisibility(value) {
            document.visibilityState = value;
            documentListeners.get('visibilitychange')?.();
        }
    };
}

describe('Solyvra local collaboration facade', () => {
    it('starts in zero-network local-live mode with a usable recruitment room', async () => {
        const storage = createStorage();
        const tab = createTab(storage, createBroadcastBus());
        const state = await tab.api.init();

        assert.equal(state.runtime.mode, 'local');
        assert.equal(state.runtime.configured, false);
        assert.equal(state.rooms.length, 1);
        assert.equal(state.rooms[0].name, 'First-team recruitment');
        assert.equal(state.profile.role, 'Scout');
        assert.equal(state.presence.length, 1);
    });

    it('removes stale local identities left by earlier builds', async () => {
        const currentId = 'member_current';
        const storage = createStorage({
            solyvra_collaboration_member_v1: currentId,
            solyvra_collaboration_v1: JSON.stringify({
                workspace: { id: 'local', name: 'Northstar Project', slug: 'northstar-project' },
                members: [{ id: 'member_stale', name: 'Local Scout', role: 'Scout' }],
                rooms: [{ id: 'room_one', name: 'First-team recruitment', sport: 'all' }],
                activeRoomId: 'room_one'
            })
        });
        const tab = createTab(storage, createBroadcastBus());
        const state = await tab.api.init();

        assert.equal(state.members.length, 1);
        assert.equal(state.members[0].id, currentId);
    });

    it('supports rooms, shared candidates, assignments, discussion, and an audit trail', async () => {
        const storage = createStorage();
        const tab = createTab(storage, createBroadcastBus());
        await tab.api.init();
        await tab.api.updateProfile({ name: 'Nora Patel', role: 'Recruitment lead', region: 'Toronto' });
        await tab.api.createRoom({
            name: 'Domestic guard · 2027',
            sport: 'basketball',
            role: 'Two-way lead guard',
            ageRange: 'U25',
            budget: 'Domestic roster slot',
            brief: 'Find a rotation-ready Canadian guard.'
        });
        const room = tab.api.snapshot().rooms.find(item => item.name === 'Domestic guard · 2027');

        await tab.api.sharePlayer({
            roomId: room.id,
            playerKey: 'basketball:demo-guard',
            playerName: 'Demo Guard',
            sport: 'basketball',
            team: 'Example Club',
            league: 'CEBL',
            source: 'Club-owned import',
            confidence: 'Verified by club'
        });
        await tab.api.updatePipeline(room.id, 'basketball:demo-guard', {
            stage: 'priority',
            assigneeId: tab.api.snapshot().profile.id,
            dueAt: '2027-02-15',
            priority: 'high'
        });
        await tab.api.addComment({
            roomId: room.id,
            subjectType: 'player',
            subjectKey: 'basketball:demo-guard',
            playerName: 'Demo Guard',
            body: 'Request two full-match clips before outreach.'
        });

        const state = tab.api.snapshot();
        const entry = state.pipeline.find(item => item.playerKey === 'basketball:demo-guard');
        assert.equal(entry.stage, 'priority');
        assert.equal(entry.assigneeId, state.profile.id);
        assert.equal(entry.dueAt, '2027-02-15');
        assert.equal(tab.api.commentsFor('player', 'basketball:demo-guard', room.id).length, 1);
        assert.ok(tab.api.roomActivity(room.id).some(item => item.type === 'player.shared'));
        assert.ok(tab.api.roomActivity(room.id).some(item => item.type === 'pipeline.updated'));
        assert.ok(tab.api.roomActivity(room.id).some(item => item.type === 'comment.added'));
    });

    it('synchronizes changes across tabs without altering private personal workspace data', async () => {
        const personal = JSON.stringify({ notes: { 'football:9': 'private note' }, shortlist: ['football:9'] });
        const storage = createStorage({ scorvia_workspace_v2: personal });
        const BroadcastChannel = createBroadcastBus();
        const first = createTab(storage, BroadcastChannel);
        const second = createTab(storage, BroadcastChannel);
        await first.api.init();
        await second.api.init();
        const room = first.api.snapshot().rooms[0];
        let observed = null;
        second.api.subscribe((state, reason) => {
            if (reason === 'comment-added') observed = state;
        });

        await first.api.addComment({
            roomId: room.id,
            subjectType: 'room',
            subjectKey: room.id,
            body: 'Live cross-tab decision note.'
        });

        assert.ok(observed, 'second tab should receive the broadcast immediately');
        assert.equal(observed.comments.at(-1).body, 'Live cross-tab decision note.');
        assert.equal(storage.getItem('scorvia_workspace_v2'), personal, 'private shortlist and notes must remain untouched');
    });

    it('bounds collaboration content and expires presence when a tab becomes hidden', async () => {
        const storage = createStorage();
        const tab = createTab(storage, createBroadcastBus());
        await tab.api.init();
        const room = tab.api.snapshot().rooms[0];
        const longMessage = `  ${'A'.repeat(1400)}\u0000  `;
        await tab.api.addComment({ roomId: room.id, subjectType: 'room', subjectKey: room.id, body: longMessage });

        assert.equal(tab.api.snapshot().comments[0].body.length, 1200);
        tab.setVisibility('hidden');
        assert.equal(tab.api.snapshot().presence.length, 0);
    });
});
