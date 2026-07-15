/**
 * Solyvra collaboration facade.
 *
 * Local mode is fully functional without a backend and synchronizes open tabs
 * through BroadcastChannel. When public Supabase configuration is present, the
 * same API can hydrate an authenticated, remotely shared recruitment room.
 */
(function () {
    'use strict';

    const VERSION = 1;
    const STATE_KEY = 'solyvra_collaboration_v1';
    const LEGACY_STATE_KEY = 'scorvia_collaboration_v1';
    const PROFILE_KEY = 'solyvra_collaboration_profile_v1';
    const MEMBER_KEY = 'solyvra_collaboration_member_v1';
    const PRESENCE_KEY = 'solyvra_collaboration_presence_v1';
    const TAB_KEY = 'solyvra_collaboration_tab_v1';
    const CHANNEL_NAME = 'solyvra-collaboration-v1';
    const PRESENCE_TTL = 45000;
    const HEARTBEAT_MS = 14000;
    const COMMENT_LIMIT = 1200;
    const ROOM_LIMIT = 80;
    const STAGES = [
        { id: 'discovering', label: 'Discovering', description: 'New candidates and early signals' },
        { id: 'review', label: 'Team review', description: 'Evidence and fit under review' },
        { id: 'priority', label: 'Priority', description: 'Decision-ready candidates' },
        { id: 'contact', label: 'Contact', description: 'Approved outreach and next steps' }
    ];
    const ROLES = ['Sporting director', 'Recruitment lead', 'Scout', 'Analyst', 'Coach', 'Agent', 'Viewer'];
    const COLORS = ['#5267ff', '#1ca889', '#8768ed', '#ff6f4f', '#c38418', '#2877a8'];
    const listeners = new Set();

    let localState;
    let cloudState = null;
    let channel = null;
    let heartbeat = null;
    let supabase = null;
    let cloudChannel = null;
    let refreshTimer = null;
    let initialized = false;
    let hydratingUserId = null;

    const runtime = {
        mode: 'local',
        status: 'ready',
        configured: false,
        message: 'Live across open tabs on this browser',
        organization: null,
        role: null,
        user: null,
        error: null
    };

    function id(prefix = 'id') {
        const value = typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
        return `${prefix}_${value}`;
    }

    function now() {
        return new Date().toISOString();
    }

    function cleanText(value, max = COMMENT_LIMIT) {
        return String(value ?? '')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .trim()
            .slice(0, max);
    }

    function cleanSlug(value) {
        return cleanText(value, 70)
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');
    }

    function readJSON(storage, key, fallback) {
        try {
            const parsed = JSON.parse(storage.getItem(key));
            return parsed ?? fallback;
        } catch (error) {
            return fallback;
        }
    }

    function writeJSON(storage, key, value) {
        try {
            storage.setItem(key, JSON.stringify(value));
            return true;
        } catch (error) {
            return false;
        }
    }

    function colorFor(value) {
        const index = String(value || '').split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) % COLORS.length;
        return COLORS[index];
    }

    function currentMemberId() {
        let memberId = localStorage.getItem(MEMBER_KEY);
        if (!memberId) {
            memberId = id('member');
            localStorage.setItem(MEMBER_KEY, memberId);
        }
        return memberId;
    }

    function currentTabId() {
        let tabId = sessionStorage.getItem(TAB_KEY);
        if (!tabId) {
            tabId = id('tab');
            sessionStorage.setItem(TAB_KEY, tabId);
        }
        return tabId;
    }

    function defaultProfile() {
        const stored = readJSON(localStorage, PROFILE_KEY, {});
        const name = cleanText(stored.name, 60) || 'Local Scout';
        return {
            id: currentMemberId(),
            name,
            role: ROLES.includes(stored.role) ? stored.role : 'Scout',
            region: cleanText(stored.region, 60) || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
            color: stored.color || colorFor(name),
            updatedAt: stored.updatedAt || now()
        };
    }

    function defaultRoom() {
        const createdAt = now();
        return {
            id: id('room'),
            name: 'First-team recruitment',
            sport: 'all',
            role: 'Priority position or roster need',
            brief: 'Turn player evidence into a clear, accountable team decision.',
            ageRange: 'Open',
            budget: 'Not set',
            deadline: '',
            status: 'active',
            createdAt,
            updatedAt: createdAt
        };
    }

    function createDefaultState() {
        const profile = defaultProfile();
        const room = defaultRoom();
        return {
            version: VERSION,
            workspace: {
                id: 'local-northstar-project',
                name: 'Northstar Project',
                slug: 'northstar-project'
            },
            members: [profile],
            rooms: [room],
            activeRoomId: room.id,
            pipeline: [],
            comments: [],
            activities: [],
            updatedAt: now()
        };
    }

    function normalizeMember(value) {
        if (!value || typeof value !== 'object' || !value.id) return null;
        const name = cleanText(value.name, 60) || 'Team member';
        return {
            id: cleanText(value.id, 120),
            name,
            role: cleanText(value.role, 50) || 'Scout',
            region: cleanText(value.region, 60),
            color: /^#[0-9a-f]{6}$/i.test(value.color || '') ? value.color : colorFor(name),
            updatedAt: value.updatedAt || now()
        };
    }

    function normalizeRoom(value) {
        if (!value || typeof value !== 'object' || !value.id) return null;
        return {
            id: cleanText(value.id, 120),
            name: cleanText(value.name, ROOM_LIMIT) || 'Untitled recruitment room',
            sport: ['all', 'football', 'basketball'].includes(value.sport) ? value.sport : 'all',
            role: cleanText(value.role, 100),
            brief: cleanText(value.brief, 500),
            ageRange: cleanText(value.ageRange, 40),
            budget: cleanText(value.budget, 60),
            deadline: cleanText(value.deadline, 30),
            status: value.status === 'archived' ? 'archived' : 'active',
            createdAt: value.createdAt || now(),
            updatedAt: value.updatedAt || value.createdAt || now()
        };
    }

    function normalizePipeline(value) {
        if (!value || typeof value !== 'object' || !value.id || !value.playerKey || !value.roomId) return null;
        return {
            id: cleanText(value.id, 120),
            roomId: cleanText(value.roomId, 120),
            playerKey: cleanText(value.playerKey, 180),
            playerName: cleanText(value.playerName, 100) || 'Player',
            sport: value.sport === 'basketball' ? 'basketball' : 'football',
            team: cleanText(value.team, 100),
            league: cleanText(value.league, 100),
            source: cleanText(value.source, 160),
            confidence: cleanText(value.confidence, 50),
            stage: STAGES.some(stage => stage.id === value.stage) ? value.stage : 'discovering',
            priority: ['monitor', 'normal', 'high', 'urgent'].includes(value.priority) ? value.priority : 'normal',
            assigneeId: cleanText(value.assigneeId, 120) || null,
            dueAt: cleanText(value.dueAt, 30),
            updatedBy: cleanText(value.updatedBy, 120),
            createdAt: value.createdAt || now(),
            updatedAt: value.updatedAt || value.createdAt || now()
        };
    }

    function normalizeComment(value) {
        if (!value || typeof value !== 'object' || !value.id || !value.subjectKey || !value.body) return null;
        return {
            id: cleanText(value.id, 120),
            roomId: cleanText(value.roomId, 120),
            subjectType: value.subjectType === 'room' ? 'room' : 'player',
            subjectKey: cleanText(value.subjectKey, 180),
            playerName: cleanText(value.playerName, 100),
            body: cleanText(value.body, COMMENT_LIMIT),
            authorId: cleanText(value.authorId, 120),
            authorName: cleanText(value.authorName, 60) || 'Team member',
            authorRole: cleanText(value.authorRole, 50),
            authorColor: /^#[0-9a-f]{6}$/i.test(value.authorColor || '') ? value.authorColor : colorFor(value.authorName),
            createdAt: value.createdAt || now(),
            editedAt: value.editedAt || null
        };
    }

    function normalizeActivity(value) {
        if (!value || typeof value !== 'object' || !value.id || !value.type) return null;
        return {
            id: cleanText(value.id, 120),
            roomId: cleanText(value.roomId, 120),
            type: cleanText(value.type, 60),
            actorId: cleanText(value.actorId, 120),
            actorName: cleanText(value.actorName, 60) || 'Team member',
            actorColor: /^#[0-9a-f]{6}$/i.test(value.actorColor || '') ? value.actorColor : colorFor(value.actorName),
            playerKey: cleanText(value.playerKey, 180),
            playerName: cleanText(value.playerName, 100),
            detail: cleanText(value.detail, 240),
            createdAt: value.createdAt || now()
        };
    }

    function normalizeState(value) {
        if (!value || typeof value !== 'object') return createDefaultState();
        const profile = defaultProfile();
        const rooms = (Array.isArray(value.rooms) ? value.rooms : []).map(normalizeRoom).filter(Boolean);
        if (!rooms.length) rooms.push(defaultRoom());
        return {
            version: VERSION,
            workspace: {
                id: cleanText(value.workspace?.id, 120) || 'local-northstar-project',
                name: cleanText(value.workspace?.name, 80) || 'Northstar Project',
                slug: cleanSlug(value.workspace?.slug) || 'northstar-project'
            },
            // Local-live tabs represent one browser identity. Drop stale local
            // identities left by earlier builds so assignment menus stay clear.
            // Remote mode hydrates its real organization member list separately.
            members: [profile],
            rooms,
            activeRoomId: rooms.some(room => room.id === value.activeRoomId) ? value.activeRoomId : rooms[0].id,
            pipeline: (Array.isArray(value.pipeline) ? value.pipeline : []).map(normalizePipeline).filter(Boolean).slice(-1000),
            comments: (Array.isArray(value.comments) ? value.comments : []).map(normalizeComment).filter(Boolean).slice(-1000),
            activities: (Array.isArray(value.activities) ? value.activities : []).map(normalizeActivity).filter(Boolean).slice(-600),
            updatedAt: value.updatedAt || now()
        };
    }

    function readLocalState() {
        return normalizeState(readJSON(localStorage, STATE_KEY, readJSON(localStorage, LEGACY_STATE_KEY, null)));
    }

    function activeState() {
        return runtime.mode === 'cloud' && cloudState ? cloudState : localState;
    }

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function profile() {
        const state = activeState();
        const runtimeId = runtime.user?.id;
        return state.members.find(member => member.id === runtimeId)
            || state.members.find(member => member.id === currentMemberId())
            || defaultProfile();
    }

    function localPresence() {
        const entries = readJSON(localStorage, PRESENCE_KEY, {});
        const cutoff = Date.now() - PRESENCE_TTL;
        const deduped = new Map();
        Object.values(entries || {}).forEach(entry => {
            if (!entry || Number(entry.activeAt) < cutoff || !entry.member?.id) return;
            const current = deduped.get(entry.member.id);
            if (!current || Number(entry.activeAt) > Number(current.activeAt)) deduped.set(entry.member.id, entry);
        });
        return [...deduped.values()].map(entry => ({
            ...entry.member,
            activeAt: new Date(Number(entry.activeAt)).toISOString(),
            context: entry.context || 'workspace',
            status: entry.status || 'online'
        }));
    }

    function getPresence() {
        if (runtime.mode === 'cloud' && runtime.cloudPresence) return Object.values(runtime.cloudPresence);
        return localPresence();
    }

    function capabilities() {
        const isCloud = runtime.mode === 'cloud';
        return {
            localLive: typeof BroadcastChannel !== 'undefined',
            remoteLive: isCloud,
            authenticated: Boolean(runtime.user),
            canWrite: !isCloud || runtime.role !== 'viewer',
            canInvite: isCloud && ['owner', 'admin'].includes(runtime.role),
            canManageRooms: !isCloud || ['owner', 'admin'].includes(runtime.role)
        };
    }

    function snapshot() {
        return {
            ...clone(activeState()),
            runtime: clone(runtime),
            presence: clone(getPresence()),
            capabilities: capabilities(),
            stages: clone(STAGES),
            roles: clone(ROLES),
            profile: clone(profile())
        };
    }

    function emit(reason = 'change') {
        const value = snapshot();
        listeners.forEach(listener => {
            try { listener(value, reason); } catch (error) { /* listener isolation */ }
        });
    }

    function broadcast(reason) {
        if (channel) channel.postMessage({ type: 'state', reason, updatedAt: localState.updatedAt });
    }

    function persistLocal(reason, updater) {
        localState = readLocalState();
        updater(localState);
        localState.updatedAt = now();
        writeJSON(localStorage, STATE_KEY, localState);
        broadcast(reason);
        heartbeatPresence();
        emit(reason);
        return snapshot();
    }

    function appendActivity(state, activity) {
        const actor = profile();
        state.activities.push(normalizeActivity({
            id: id('activity'),
            roomId: activity.roomId || state.activeRoomId,
            type: activity.type,
            actorId: actor.id,
            actorName: actor.name,
            actorColor: actor.color,
            playerKey: activity.playerKey,
            playerName: activity.playerName,
            detail: activity.detail,
            createdAt: now()
        }));
        state.activities = state.activities.filter(Boolean).slice(-600);
    }

    function updateProfile(input) {
        const existing = defaultProfile();
        const next = normalizeMember({
            ...existing,
            name: cleanText(input?.name, 60) || existing.name,
            role: ROLES.includes(input?.role) ? input.role : existing.role,
            region: cleanText(input?.region, 60) || existing.region,
            color: input?.color || existing.color,
            updatedAt: now()
        });
        writeJSON(localStorage, PROFILE_KEY, next);
        if (runtime.mode === 'cloud' && supabase && runtime.user) {
            return cloudUpdateProfile(next);
        }
        return Promise.resolve(persistLocal('profile-updated', state => {
            const index = state.members.findIndex(member => member.id === next.id);
            if (index >= 0) state.members[index] = next;
            else state.members.push(next);
            appendActivity(state, { type: 'profile.updated', detail: `updated their team profile` });
        }));
    }

    function createRoom(input) {
        const roomName = cleanText(input?.name, ROOM_LIMIT);
        if (!roomName) return Promise.reject(new Error('Room name is required.'));
        const room = normalizeRoom({
            id: id('room'),
            name: roomName,
            sport: input?.sport,
            role: input?.role,
            brief: input?.brief,
            ageRange: input?.ageRange,
            budget: input?.budget,
            deadline: input?.deadline,
            status: 'active',
            createdAt: now(),
            updatedAt: now()
        });
        if (runtime.mode === 'cloud') return cloudCreateRoom(room);
        return Promise.resolve(persistLocal('room-created', state => {
            state.rooms.push(room);
            state.activeRoomId = room.id;
            appendActivity(state, { roomId: room.id, type: 'room.created', detail: `created ${room.name}` });
        }));
    }

    function updateRoom(roomId, input) {
        if (runtime.mode === 'cloud') return cloudUpdateRoom(roomId, input);
        return Promise.resolve(persistLocal('room-updated', state => {
            const room = state.rooms.find(item => item.id === roomId);
            if (!room) throw new Error('Recruitment room not found.');
            Object.assign(room, normalizeRoom({ ...room, ...input, id: room.id, updatedAt: now() }));
            appendActivity(state, { roomId, type: 'room.updated', detail: `updated ${room.name}` });
        }));
    }

    function setActiveRoom(roomId) {
        if (!activeState().rooms.some(room => room.id === roomId)) return snapshot();
        if (runtime.mode === 'cloud') {
            cloudState.activeRoomId = roomId;
            sessionStorage.setItem('solyvra_active_cloud_room', roomId);
            emit('room-selected');
            return snapshot();
        }
        return persistLocal('room-selected', state => { state.activeRoomId = roomId; });
    }

    function playerPayload(input) {
        return {
            playerKey: cleanText(input?.playerKey, 180),
            playerName: cleanText(input?.playerName, 100) || 'Player',
            sport: input?.sport === 'basketball' ? 'basketball' : 'football',
            team: cleanText(input?.team, 100),
            league: cleanText(input?.league, 100),
            source: cleanText(input?.source, 160),
            confidence: cleanText(input?.confidence, 50)
        };
    }

    function sharePlayer(input) {
        const data = playerPayload(input);
        const roomId = cleanText(input?.roomId, 120) || activeState().activeRoomId;
        if (!data.playerKey) return Promise.reject(new Error('Player reference is required.'));
        if (runtime.mode === 'cloud') return cloudSharePlayer({ ...data, roomId });
        return Promise.resolve(persistLocal('player-shared', state => {
            const existing = state.pipeline.find(item => item.roomId === roomId && item.playerKey === data.playerKey);
            if (existing) {
                Object.assign(existing, data, { updatedAt: now(), updatedBy: profile().id });
                return;
            }
            state.pipeline.push(normalizePipeline({
                id: id('pipeline'),
                roomId,
                ...data,
                stage: 'discovering',
                priority: 'normal',
                updatedBy: profile().id,
                createdAt: now(),
                updatedAt: now()
            }));
            appendActivity(state, { roomId, type: 'player.shared', playerKey: data.playerKey, playerName: data.playerName, detail: 'added to the recruitment room' });
        }));
    }

    function removePlayer(roomId, playerKey) {
        if (runtime.mode === 'cloud') return cloudRemovePlayer(roomId, playerKey);
        return Promise.resolve(persistLocal('player-removed', state => {
            const entry = state.pipeline.find(item => item.roomId === roomId && item.playerKey === playerKey);
            state.pipeline = state.pipeline.filter(item => !(item.roomId === roomId && item.playerKey === playerKey));
            if (entry) appendActivity(state, { roomId, type: 'player.removed', playerKey, playerName: entry.playerName, detail: 'removed from the room' });
        }));
    }

    function updatePipeline(roomId, playerKey, changes) {
        if (runtime.mode === 'cloud') return cloudUpdatePipeline(roomId, playerKey, changes);
        return Promise.resolve(persistLocal('pipeline-updated', state => {
            const entry = state.pipeline.find(item => item.roomId === roomId && item.playerKey === playerKey);
            if (!entry) throw new Error('Share the player with this room first.');
            const oldStage = entry.stage;
            if (changes.stage && STAGES.some(stage => stage.id === changes.stage)) entry.stage = changes.stage;
            if ('assigneeId' in changes) entry.assigneeId = cleanText(changes.assigneeId, 120) || null;
            if ('dueAt' in changes) entry.dueAt = cleanText(changes.dueAt, 30);
            if (changes.priority && ['monitor', 'normal', 'high', 'urgent'].includes(changes.priority)) entry.priority = changes.priority;
            entry.updatedAt = now();
            entry.updatedBy = profile().id;
            const assigned = state.members.find(member => member.id === entry.assigneeId);
            const detail = oldStage !== entry.stage
                ? `moved to ${STAGES.find(stage => stage.id === entry.stage)?.label || entry.stage}`
                : assigned ? `assigned to ${assigned.name}` : 'updated the review brief';
            appendActivity(state, { roomId, type: 'pipeline.updated', playerKey, playerName: entry.playerName, detail });
        }));
    }

    function addComment(input) {
        const body = cleanText(input?.body, COMMENT_LIMIT);
        if (!body) return Promise.reject(new Error('Write a message before posting.'));
        const state = activeState();
        const actor = profile();
        const roomId = cleanText(input?.roomId, 120) || state.activeRoomId;
        const subjectType = input?.subjectType === 'room' ? 'room' : 'player';
        const subjectKey = cleanText(input?.subjectKey || (subjectType === 'room' ? roomId : input?.playerKey), 180);
        if (!subjectKey) return Promise.reject(new Error('Discussion subject is required.'));
        const comment = normalizeComment({
            id: id('comment'),
            roomId,
            subjectType,
            subjectKey,
            playerName: input?.playerName,
            body,
            authorId: actor.id,
            authorName: actor.name,
            authorRole: actor.role,
            authorColor: actor.color,
            createdAt: now()
        });
        if (runtime.mode === 'cloud') return cloudAddComment(comment);
        return Promise.resolve(persistLocal('comment-added', local => {
            local.comments.push(comment);
            local.comments = local.comments.slice(-1000);
            appendActivity(local, {
                roomId,
                type: 'comment.added',
                playerKey: subjectType === 'player' ? subjectKey : '',
                playerName: comment.playerName,
                detail: subjectType === 'room' ? 'posted in the room discussion' : 'commented on a player'
            });
        }));
    }

    function commentsFor(subjectType, subjectKey, roomId = activeState().activeRoomId) {
        return activeState().comments
            .filter(comment => comment.roomId === roomId && comment.subjectType === subjectType && comment.subjectKey === subjectKey)
            .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    }

    function roomPipeline(roomId = activeState().activeRoomId) {
        return activeState().pipeline.filter(item => item.roomId === roomId);
    }

    function roomActivity(roomId = activeState().activeRoomId, limit = 40) {
        return activeState().activities
            .filter(item => !roomId || item.roomId === roomId)
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
            .slice(0, limit);
    }

    function heartbeatPresence(context = runtime.context || 'workspace') {
        if (document.visibilityState === 'hidden') return;
        const entries = readJSON(localStorage, PRESENCE_KEY, {});
        const cutoff = Date.now() - PRESENCE_TTL;
        Object.keys(entries).forEach(key => {
            if (!entries[key] || Number(entries[key].activeAt) < cutoff) delete entries[key];
        });
        entries[currentTabId()] = {
            tabId: currentTabId(),
            member: profile(),
            context,
            status: 'online',
            activeAt: Date.now()
        };
        writeJSON(localStorage, PRESENCE_KEY, entries);
        if (channel) channel.postMessage({ type: 'presence' });
        if (cloudChannel && runtime.mode === 'cloud') {
            cloudChannel.track({
                id: profile().id,
                name: profile().name,
                role: profile().role,
                color: profile().color,
                context,
                activeAt: now()
            }).catch(() => {});
        }
    }

    function setPresenceContext(context) {
        runtime.context = cleanText(context, 180) || 'workspace';
        heartbeatPresence(runtime.context);
        emit('presence');
    }

    function removePresence() {
        const entries = readJSON(localStorage, PRESENCE_KEY, {});
        delete entries[currentTabId()];
        writeJSON(localStorage, PRESENCE_KEY, entries);
        if (channel) channel.postMessage({ type: 'presence' });
    }

    function subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        listeners.add(listener);
        if (initialized) listener(snapshot(), 'subscribed');
        return () => listeners.delete(listener);
    }

    function configuredCloud() {
        const config = window.SOLYVRA_CONFIG || {};
        return Boolean(/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.supabaseUrl || '') && cleanText(config.supabasePublishableKey, 500));
    }

    async function ensureSupabase() {
        if (supabase) return supabase;
        if (!configuredCloud()) throw new Error('Add the public Supabase URL and publishable key in config.js first.');
        const config = window.SOLYVRA_CONFIG;
        const module = await import('./vendor/supabase.js');
        supabase = module.createClient(config.supabaseUrl, config.supabasePublishableKey, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
            realtime: { params: { eventsPerSecond: 10 } }
        });
        return supabase;
    }

    function cloudFailure(error, fallback = 'Cloud collaboration is unavailable.') {
        runtime.error = cleanText(error?.message || error, 220) || fallback;
        runtime.status = runtime.user ? 'error' : 'needs-auth';
        runtime.message = runtime.error;
        emit('cloud-error');
        throw error instanceof Error ? error : new Error(runtime.error);
    }

    async function signIn(email) {
        const value = cleanText(email, 160).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('Enter a valid work email.');
        const client = await ensureSupabase();
        const redirectTo = `${location.origin}${location.pathname}${location.search}`;
        const { error } = await client.auth.signInWithOtp({ email: value, options: { emailRedirectTo: redirectTo } });
        if (error) return cloudFailure(error, 'The sign-in link could not be sent.');
        runtime.status = 'email-sent';
        runtime.message = `Secure sign-in link sent to ${value}`;
        emit('auth-email-sent');
        return snapshot();
    }

    async function signOut() {
        if (supabase) await supabase.auth.signOut();
        if (cloudChannel && supabase) await supabase.removeChannel(cloudChannel);
        cloudChannel = null;
        cloudState = null;
        runtime.mode = 'local';
        runtime.status = 'ready';
        runtime.message = 'Live across open tabs on this browser';
        runtime.organization = null;
        runtime.role = null;
        runtime.user = null;
        runtime.error = null;
        emit('signed-out');
        return snapshot();
    }

    async function cloudUpdateProfile(next) {
        const client = await ensureSupabase();
        const { error } = await client.from('profiles').upsert({
            id: runtime.user.id,
            display_name: next.name,
            job_title: next.role,
            region: next.region,
            avatar_color: next.color,
            updated_at: now()
        });
        if (error) return cloudFailure(error);
        await refreshCloud();
        return snapshot();
    }

    function mapProfile(record) {
        const value = Array.isArray(record) ? record[0] : record;
        if (!value) return null;
        return normalizeMember({
            id: value.id || value.user_id,
            name: value.display_name,
            role: value.job_title,
            region: value.region,
            color: value.avatar_color,
            updatedAt: value.updated_at
        });
    }

    async function findMembership() {
        const config = window.SOLYVRA_CONFIG || {};
        const slug = cleanSlug(config.workspaceSlug) || 'northstar-project';
        const { data, error } = await supabase
            .from('organization_members')
            .select('organization_id, role, organizations!inner(id, name, slug)')
            .eq('user_id', runtime.user.id)
            .eq('status', 'active')
            .eq('organizations.slug', slug)
            .maybeSingle();
        if (error) throw error;
        return data;
    }

    async function acceptInviteFromURL() {
        const token = new URLSearchParams(location.search).get('invite');
        if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return false;
        const { data, error } = await supabase.rpc('accept_organization_invite', { invite_token: token });
        if (error) throw error;
        if (data?.slug) window.SOLYVRA_CONFIG.workspaceSlug = cleanSlug(data.slug);
        const url = new URL(location.href);
        url.searchParams.delete('invite');
        history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        return true;
    }

    async function hydrateCloud(session) {
        if (hydratingUserId === session.user.id) return;
        hydratingUserId = session.user.id;
        try {
        runtime.user = { id: session.user.id, email: session.user.email || '' };
        runtime.status = 'connecting';
        runtime.message = 'Securing your team workspace…';
        emit('cloud-connecting');
        const localProfile = defaultProfile();
        const { error: profileError } = await supabase.from('profiles').upsert({
            id: session.user.id,
            display_name: localProfile.name === 'Local Scout' ? (session.user.email?.split('@')[0] || 'Team member') : localProfile.name,
            job_title: localProfile.role,
            region: localProfile.region,
            avatar_color: localProfile.color,
            updated_at: now()
        }, { onConflict: 'id', ignoreDuplicates: true });
        if (profileError) throw profileError;
        await acceptInviteFromURL();
        const membership = await findMembership();
        if (!membership) {
            runtime.status = 'workspace-required';
            runtime.message = 'Create this workspace or open a valid invite link.';
            runtime.mode = 'local';
            emit('workspace-required');
            return;
        }
        const org = Array.isArray(membership.organizations) ? membership.organizations[0] : membership.organizations;
        runtime.organization = org;
        runtime.role = membership.role;
        runtime.mode = 'cloud';
        await refreshCloud();
        await subscribeCloud();
        runtime.status = 'synced';
        runtime.message = 'Remote team workspace is live';
        runtime.error = null;
        emit('cloud-synced');
        } finally {
            hydratingUserId = null;
        }
    }

    async function refreshCloud() {
        if (!supabase || !runtime.organization) return;
        const organizationId = runtime.organization.id;
        const [memberResult, roomResult, pipelineResult, commentResult, activityResult] = await Promise.all([
            supabase.from('organization_members').select('user_id, role, profiles(id, display_name, job_title, region, avatar_color, updated_at)').eq('organization_id', organizationId).eq('status', 'active'),
            supabase.from('recruitment_rooms').select('*').eq('organization_id', organizationId).order('created_at'),
            supabase.from('player_pipeline').select('*').eq('organization_id', organizationId).order('updated_at'),
            supabase.from('discussion_messages').select('*, profiles(display_name, job_title, avatar_color)').eq('organization_id', organizationId).order('created_at'),
            supabase.from('activity_events').select('*, profiles(display_name, avatar_color)').eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(600)
        ]);
        const failure = [memberResult, roomResult, pipelineResult, commentResult, activityResult].find(result => result.error);
        if (failure) throw failure.error;
        const members = memberResult.data.map(member => {
            const mapped = mapProfile(member.profiles) || normalizeMember({ id: member.user_id, name: 'Team member' });
            mapped.role = mapped.role || member.role;
            mapped.permissionRole = member.role;
            return mapped;
        });
        const rooms = roomResult.data.map(row => normalizeRoom({
            id: row.id, name: row.name, sport: row.sport, role: row.role_brief, brief: row.brief,
            ageRange: row.age_range, budget: row.budget, deadline: row.deadline,
            status: row.status, createdAt: row.created_at, updatedAt: row.updated_at
        })).filter(Boolean);
        const selected = sessionStorage.getItem('solyvra_active_cloud_room');
        const activeRoomId = rooms.some(room => room.id === selected) ? selected : rooms[0]?.id || '';
        cloudState = normalizeState({
            version: VERSION,
            workspace: { id: organizationId, name: runtime.organization.name, slug: runtime.organization.slug },
            members,
            rooms,
            activeRoomId,
            pipeline: pipelineResult.data.map(row => normalizePipeline({
                id: row.id, roomId: row.room_id, playerKey: row.player_key,
                playerName: row.player_snapshot?.name, sport: row.player_snapshot?.sport,
                team: row.player_snapshot?.team, league: row.player_snapshot?.league,
                source: row.player_snapshot?.source, confidence: row.player_snapshot?.confidence,
                stage: row.stage, priority: row.priority, assigneeId: row.assignee_id,
                dueAt: row.due_at, updatedBy: row.updated_by, createdAt: row.created_at, updatedAt: row.updated_at
            })).filter(Boolean),
            comments: commentResult.data.map(row => normalizeComment({
                id: row.id, roomId: row.room_id, subjectType: row.subject_type,
                subjectKey: row.subject_key, playerName: row.subject_snapshot?.name,
                body: row.body, authorId: row.author_id,
                authorName: row.profiles?.display_name, authorRole: row.profiles?.job_title,
                authorColor: row.profiles?.avatar_color, createdAt: row.created_at, editedAt: row.edited_at
            })).filter(Boolean),
            activities: activityResult.data.map(row => normalizeActivity({
                id: row.id, roomId: row.room_id, type: row.event_type,
                actorId: row.actor_id, actorName: row.profiles?.display_name,
                actorColor: row.profiles?.avatar_color, playerKey: row.player_key,
                playerName: row.metadata?.player_name, detail: row.metadata?.detail,
                createdAt: row.created_at
            })).filter(Boolean),
            updatedAt: now()
        });
        cloudState.members = members;
        if (!cloudState.rooms.length) cloudState.rooms = [];
        emit('cloud-refresh');
    }

    function scheduleCloudRefresh() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => refreshCloud().catch(error => {
            runtime.error = cleanText(error.message, 220);
            emit('cloud-refresh-error');
        }), 120);
    }

    async function subscribeCloud() {
        if (cloudChannel) await supabase.removeChannel(cloudChannel);
        const organizationId = runtime.organization.id;
        runtime.cloudPresence = {};
        cloudChannel = supabase.channel(`organization:${organizationId}`, {
            config: { private: true, presence: { key: runtime.user.id } }
        });
        ['recruitment_rooms', 'player_pipeline', 'discussion_messages', 'activity_events', 'organization_members'].forEach(table => {
            cloudChannel.on('postgres_changes', {
                event: '*', schema: 'public', table, filter: `organization_id=eq.${organizationId}`
            }, scheduleCloudRefresh);
        });
        cloudChannel.on('presence', { event: 'sync' }, () => {
            const raw = cloudChannel.presenceState();
            runtime.cloudPresence = Object.fromEntries(Object.values(raw).flat().map(entry => [entry.id, entry]));
            emit('presence');
        });
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Realtime connection timed out.')), 12000);
            cloudChannel.subscribe(status => {
                if (status === 'SUBSCRIBED') {
                    clearTimeout(timeout);
                    heartbeatPresence();
                    resolve();
                }
                if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) {
                    clearTimeout(timeout);
                    reject(new Error('Secure realtime channel could not connect.'));
                }
            });
        });
    }

    async function createWorkspace(name) {
        const client = await ensureSupabase();
        const workspaceName = cleanText(name, 80);
        if (!workspaceName) throw new Error('Workspace name is required.');
        const slug = cleanSlug(workspaceName);
        const { error } = await client.rpc('create_organization', { workspace_name: workspaceName, workspace_slug: slug });
        if (error) return cloudFailure(error, 'The workspace could not be created.');
        window.SOLYVRA_CONFIG.workspaceSlug = slug;
        const { data } = await client.auth.getSession();
        await hydrateCloud(data.session);
        return snapshot();
    }

    async function createInvite(role = 'scout') {
        if (!runtime.organization) throw new Error('Connect a remote workspace first.');
        const safeRole = ['admin', 'scout', 'analyst', 'viewer'].includes(role) ? role : 'scout';
        const { data, error } = await supabase.rpc('create_organization_invite', {
            target_organization_id: runtime.organization.id,
            member_role: safeRole
        });
        if (error) return cloudFailure(error, 'The invite could not be created.');
        const token = typeof data === 'string' ? data : data?.token;
        return `${location.origin}${location.pathname}?invite=${encodeURIComponent(token)}`;
    }

    async function cloudCreateRoom(room) {
        const { error } = await supabase.from('recruitment_rooms').insert({
            id: room.id.replace(/^room_/, ''), organization_id: runtime.organization.id,
            name: room.name, sport: room.sport, role_brief: room.role, brief: room.brief,
            age_range: room.ageRange, budget: room.budget, deadline: room.deadline || null
        });
        if (error) return cloudFailure(error);
        await refreshCloud();
        const match = cloudState.rooms.find(item => item.name === room.name);
        if (match) setActiveRoom(match.id);
        return snapshot();
    }

    async function cloudUpdateRoom(roomId, input) {
        const existing = cloudState.rooms.find(room => room.id === roomId);
        if (!existing) throw new Error('Recruitment room not found.');
        const room = normalizeRoom({ ...existing, ...input, id: roomId });
        const { error } = await supabase.from('recruitment_rooms').update({
            name: room.name, sport: room.sport, role_brief: room.role, brief: room.brief,
            age_range: room.ageRange, budget: room.budget, deadline: room.deadline || null,
            status: room.status
        }).eq('id', roomId).eq('organization_id', runtime.organization.id);
        if (error) return cloudFailure(error);
        await refreshCloud();
        return snapshot();
    }

    async function cloudSharePlayer(data) {
        const payload = {
            organization_id: runtime.organization.id,
            room_id: data.roomId,
            player_key: data.playerKey,
            player_snapshot: {
                name: data.playerName, sport: data.sport, team: data.team, league: data.league,
                source: data.source, confidence: data.confidence
            },
            stage: 'discovering', priority: 'normal'
        };
        const { error } = await supabase.from('player_pipeline').upsert(payload, { onConflict: 'room_id,player_key' });
        if (error) return cloudFailure(error);
        await refreshCloud();
        return snapshot();
    }

    async function cloudRemovePlayer(roomId, playerKey) {
        const { error } = await supabase.from('player_pipeline').delete()
            .eq('organization_id', runtime.organization.id).eq('room_id', roomId).eq('player_key', playerKey);
        if (error) return cloudFailure(error);
        await refreshCloud();
        return snapshot();
    }

    async function cloudUpdatePipeline(roomId, playerKey, changes) {
        const patch = {};
        if (changes.stage && STAGES.some(stage => stage.id === changes.stage)) patch.stage = changes.stage;
        if ('assigneeId' in changes) patch.assignee_id = cleanText(changes.assigneeId, 120) || null;
        if ('dueAt' in changes) patch.due_at = cleanText(changes.dueAt, 30) || null;
        if (changes.priority && ['monitor', 'normal', 'high', 'urgent'].includes(changes.priority)) patch.priority = changes.priority;
        const { error } = await supabase.from('player_pipeline').update(patch)
            .eq('organization_id', runtime.organization.id).eq('room_id', roomId).eq('player_key', playerKey);
        if (error) return cloudFailure(error);
        await refreshCloud();
        return snapshot();
    }

    async function cloudAddComment(comment) {
        const { error } = await supabase.from('discussion_messages').insert({
            id: comment.id.replace(/^comment_/, ''), organization_id: runtime.organization.id,
            room_id: comment.roomId, subject_type: comment.subjectType,
            subject_key: comment.subjectKey, subject_snapshot: { name: comment.playerName }, body: comment.body
        });
        if (error) return cloudFailure(error);
        await refreshCloud();
        return snapshot();
    }

    async function startCloud() {
        runtime.configured = configuredCloud();
        if (!runtime.configured) return;
        runtime.status = 'connecting';
        runtime.message = 'Checking for a secure team session…';
        emit('cloud-configured');
        try {
            const client = await ensureSupabase();
            client.auth.onAuthStateChange((event, session) => {
                setTimeout(() => {
                    if (event === 'SIGNED_IN' && session) hydrateCloud(session).catch(error => {
                        runtime.status = 'error';
                        runtime.error = cleanText(error.message, 220);
                        runtime.message = 'Local live mode remains available';
                        emit('cloud-unavailable');
                    });
                    if (event === 'SIGNED_OUT' && runtime.user) signOut();
                }, 0);
            });
            const { data, error } = await client.auth.getSession();
            if (error) throw error;
            if (data.session) await hydrateCloud(data.session);
            else {
                runtime.status = 'needs-auth';
                runtime.message = 'Sign in to collaborate across devices';
                emit('auth-required');
            }
        } catch (error) {
            runtime.mode = 'local';
            runtime.status = 'error';
            runtime.error = cleanText(error.message, 220);
            runtime.message = 'Local live mode remains available';
            emit('cloud-unavailable');
        }
    }

    async function init() {
        if (initialized) return snapshot();
        localState = readLocalState();
        writeJSON(localStorage, STATE_KEY, localState);
        if (typeof BroadcastChannel !== 'undefined') {
            channel = new BroadcastChannel(CHANNEL_NAME);
            channel.addEventListener('message', event => {
                if (event.data?.type === 'state') {
                    localState = readLocalState();
                    emit(event.data.reason || 'remote-change');
                }
                if (event.data?.type === 'presence') emit('presence');
            });
        }
        window.addEventListener('storage', event => {
            if (event.key === STATE_KEY) {
                localState = readLocalState();
                emit('storage-change');
            }
            if (event.key === PRESENCE_KEY) emit('presence');
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') removePresence();
            else heartbeatPresence();
        });
        window.addEventListener('beforeunload', removePresence);
        heartbeatPresence();
        heartbeat = setInterval(heartbeatPresence, HEARTBEAT_MS);
        initialized = true;
        emit('initialized');
        startCloud();
        return snapshot();
    }

    const collaboration = Object.freeze({
        init,
        subscribe,
        snapshot,
        capabilities,
        updateProfile,
        createRoom,
        updateRoom,
        setActiveRoom,
        sharePlayer,
        removePlayer,
        updatePipeline,
        addComment,
        commentsFor,
        roomPipeline,
        roomActivity,
        setPresenceContext,
        signIn,
        signOut,
        createWorkspace,
        createInvite,
        constants: Object.freeze({ STAGES, ROLES, COMMENT_LIMIT, STATE_KEY, PRESENCE_KEY })
    });
    window.SolyvraCollaboration = collaboration;
    window.ScorviaCollaboration = collaboration;
})();
