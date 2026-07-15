/**
 * Solyvra — local-first, multi-sport recruitment decision workspace.
 * No account, paid API, or backend is required for the core workflow.
 */
(function () {
    'use strict';

    const CONFIG = {
        pageSize: 12,
        maxCompare: 3,
        storageKey: 'scorvia_workspace_v2',
        importsKey: 'scorvia_imports_v2'
    };

    const VIEW_LABELS = {
        dashboard: 'Command centre',
        players: 'Player database',
        shortlist: 'Shortlist',
        team: 'Recruitment rooms',
        compare: 'Compare',
        data: 'Data hub'
    };

    const COLORS = ['#5267ff', '#1ca889', '#8768ed', '#ff6f4f', '#91a0b6', '#d0a23d'];

    const Storage = {
        get(key, fallback) {
            try {
                const value = localStorage.getItem(key);
                return value ? JSON.parse(value) : fallback;
            } catch (error) {
                return fallback;
            }
        },
        set(key, value) {
            try {
                localStorage.setItem(key, JSON.stringify(value));
                return true;
            } catch (error) {
                return false;
            }
        }
    };

    const Utils = {
        escape(value) {
            return String(value ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        },
        number(value, fallback = 0) {
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : fallback;
        },
        clamp(value, min = 0, max = 100) {
            return Math.min(max, Math.max(min, value));
        },
        initials(name) {
            return String(name || '?')
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map(part => part[0] || '')
                .join('')
                .toUpperCase();
        },
        slug(value) {
            return String(value || '')
                .toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 70);
        },
        key(player) {
            return `${player.sport}:${player.id}`;
        },
        formatDate(value) {
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) return 'Unknown';
            return new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
        },
        daysOld(value) {
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) return null;
            return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
        },
        currency(value) {
            const numeric = Utils.number(value);
            if (!numeric) return '—';
            return `€${numeric >= 10 ? numeric.toFixed(0) : numeric.toFixed(1)}m`;
        },
        scoreTone(score) {
            if (score >= 90) return { color: '#15886f', soft: '#e8f8f4' };
            if (score >= 82) return { color: '#5267ff', soft: '#edf0ff' };
            if (score >= 72) return { color: '#a96b1b', soft: '#fff5df' };
            return { color: '#758197', soft: '#f0f2f5' };
        },
        avatarTone(name) {
            const palettes = [
                ['#edf0ff', '#5267ff'],
                ['#e8f8f4', '#15886f'],
                ['#f2efff', '#7154cf'],
                ['#fff0eb', '#d2674e'],
                ['#f5f1e8', '#9b762d']
            ];
            const index = String(name || '').split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) % palettes.length;
            return palettes[index];
        },
        debounce(fn, wait = 180) {
            let timeout;
            return function (...args) {
                clearTimeout(timeout);
                timeout = setTimeout(() => fn.apply(this, args), wait);
            };
        }
    };

    function calculateFootballScores(player) {
        const age = Utils.number(player.age, 25);
        const xgi = Utils.number(player.xgi_per_90);
        const games = Utils.number(player.games);
        const undervaluation = Math.max(0, Utils.number(player.undervaluation_pct));
        const output = Utils.number(player.goals) + Utils.number(player.assists);
        const potential = Utils.clamp(98 - Math.max(0, age - 18) * 2.45 + Math.min(8, xgi * 8), 50, 98);
        const readiness = Utils.clamp(54 + Math.min(26, games * 1.2) + Math.min(16, xgi * 18) + Math.min(8, output * .45), 48, 98);
        const edge = Math.log2(1 + undervaluation) * 2.3;
        const score = Utils.clamp(48 + xgi * 21 + edge + Math.min(6, output * .2) - Math.max(0, age - 29) * 1.2, 48, 97);
        return {
            score: Math.round(score),
            potential: Math.round(potential),
            readiness: Math.round(readiness)
        };
    }

    function statusForScore(score, readiness) {
        if (score >= 94) return 'Franchise';
        if (readiness >= 92 && score >= 80) return 'Ready now';
        if (score >= 85) return 'Priority';
        return 'Monitor';
    }

    function normalizeFootballData() {
        if (typeof PLAYER_DATA === 'undefined') return [];
        const categoryNames = {
            undervalued: 'Value signal',
            expiringContracts: 'Contract opportunity',
            bargains: 'Bargain',
            topPerformers: 'Top performer',
            risingStars: 'Rising talent',
            hiddenGems: 'Hidden gem'
        };
        const map = new Map();

        Object.entries(categoryNames).forEach(([category, label]) => {
            const records = Array.isArray(PLAYER_DATA[category]) ? PLAYER_DATA[category] : [];
            records.forEach((raw, index) => {
                if (!raw || !raw.name) return;
                const id = raw.id ?? `${Utils.slug(raw.name)}-${Utils.slug(raw.team)}-${index}`;
                const existing = map.get(String(id));
                if (existing) {
                    if (!existing.tags.includes(label)) existing.tags.push(label);
                    return;
                }
                const scores = calculateFootballScores(raw);
                const position = raw.position || '—';
                map.set(String(id), {
                    ...raw,
                    id: String(id),
                    sport: 'football',
                    name: String(raw.name),
                    team: String(raw.team || 'Unattached'),
                    league: String(raw.league || 'Unknown competition'),
                    age: Utils.number(raw.age),
                    nationality: String(raw.nationality || raw.country || 'Unknown'),
                    position,
                    positionLabel: ({ F: 'Forward', M: 'Midfielder', D: 'Defender', GK: 'Goalkeeper' })[position] || position,
                    score: scores.score,
                    potential: scores.potential,
                    readiness: scores.readiness,
                    status: statusForScore(scores.score, scores.readiness),
                    archetype: raw.is_hidden_gem ? 'Emerging market profile' : label,
                    confidence: raw.valuation_confidence || (raw.tm_verified ? 'verified' : 'estimated'),
                    source: raw.valuation_source || PLAYER_DATA.dataSource || 'Football snapshot',
                    updatedAt: PLAYER_DATA.lastUpdated,
                    season: PLAYER_DATA.season,
                    tags: [label],
                    isCustom: false
                });
            });
        });
        return [...map.values()];
    }

    function normalizeBasketballData() {
        if (typeof BASKETBALL_DATA === 'undefined' || !Array.isArray(BASKETBALL_DATA.players)) return [];
        return BASKETBALL_DATA.players.map(raw => ({
            ...raw,
            id: String(raw.id),
            sport: 'basketball',
            name: String(raw.name),
            team: String(raw.team || 'Unattached'),
            league: String(raw.league || 'Unknown competition'),
            age: Utils.number(raw.age),
            nationality: String(raw.nationality || 'Unknown'),
            position: String(raw.position || '—'),
            positionLabel: String(raw.position || '—'),
            score: Math.round(Utils.clamp(Utils.number(raw.impact, 70))),
            potential: Math.round(Utils.clamp(Utils.number(raw.potential, 70))),
            readiness: Math.round(Utils.clamp(Utils.number(raw.readiness, 70))),
            status: raw.status || statusForScore(raw.impact, raw.readiness),
            source: BASKETBALL_DATA.dataSource,
            updatedAt: BASKETBALL_DATA.lastUpdated,
            season: BASKETBALL_DATA.season,
            tags: [raw.archetype || 'Basketball profile'],
            isCustom: false
        }));
    }

    function normalizeImportedPlayer(raw, index) {
        const sportValue = String(raw.sport || 'football').trim().toLowerCase();
        const sport = ['basketball', 'basket', 'hoops'].includes(sportValue) ? 'basketball' : 'football';
        const name = String(raw.name || '').trim();
        const team = String(raw.team || '').trim();
        const league = String(raw.league || raw.competition || '').trim();
        const age = Utils.number(raw.age);
        const baseId = raw.id || `${Utils.slug(name)}-${Utils.slug(team)}-${index}`;
        const common = {
            ...raw,
            id: `custom-${baseId}`,
            sport,
            name,
            team,
            league,
            age,
            nationality: String(raw.nationality || raw.country || 'Unknown'),
            position: String(raw.position || '—'),
            positionLabel: String(raw.position || '—'),
            source: 'Local CSV import',
            updatedAt: new Date().toISOString(),
            season: raw.season || 'Custom',
            confidence: 'local',
            tags: ['Imported'],
            isCustom: true
        };

        if (sport === 'basketball') {
            common.points = Utils.number(raw.points ?? raw.ppg);
            common.rebounds = Utils.number(raw.rebounds ?? raw.rpg);
            common.assists = Utils.number(raw.assists ?? raw.apg);
            common.steals = Utils.number(raw.steals ?? raw.spg);
            common.blocks = Utils.number(raw.blocks ?? raw.bpg);
            common.ts_pct = Utils.number(raw.ts_pct ?? raw.true_shooting);
            common.fg_pct = Utils.number(raw.fg_pct);
            common.three_pct = Utils.number(raw.three_pct ?? raw.three_point_pct);
            common.usage_pct = Utils.number(raw.usage_pct);
            common.potential = Math.round(Utils.clamp(Utils.number(raw.potential, 70)));
            common.readiness = Math.round(Utils.clamp(Utils.number(raw.readiness, 70)));
            common.score = Math.round(Utils.clamp(Utils.number(raw.score ?? raw.impact, (common.potential + common.readiness) / 2)));
            common.archetype = raw.archetype || 'Imported basketball profile';
        } else {
            common.goals = Utils.number(raw.goals);
            common.assists = Utils.number(raw.assists);
            common.xgi_per_90 = Utils.number(raw.xgi_per_90 ?? raw.xgi90);
            common.market_value_eur_m = Utils.number(raw.market_value_eur_m ?? raw.market_value);
            common.fair_value_eur_m = Utils.number(raw.fair_value_eur_m ?? raw.fair_value);
            common.undervaluation_pct = Utils.number(raw.undervaluation_pct);
            const scores = calculateFootballScores(common);
            common.potential = Math.round(Utils.clamp(Utils.number(raw.potential, scores.potential)));
            common.readiness = Math.round(Utils.clamp(Utils.number(raw.readiness, scores.readiness)));
            common.score = Math.round(Utils.clamp(Utils.number(raw.score, scores.score)));
            common.archetype = raw.archetype || 'Imported football profile';
        }
        common.status = raw.status || statusForScore(common.score, common.readiness);
        return common;
    }

    const basePlayers = {
        football: normalizeFootballData(),
        basketball: normalizeBasketballData()
    };

    const importedRaw = Storage.get(CONFIG.importsKey, []);
    const importedPlayers = Array.isArray(importedRaw)
        ? importedRaw.filter(item => item && item.name && item.team && item.league).map(normalizeImportedPlayer)
        : [];

    const saved = Storage.get(CONFIG.storageKey, {});
    const state = {
        sport: saved.sport === 'basketball' ? 'basketball' : 'football',
        view: VIEW_LABELS[saved.view] ? saved.view : 'dashboard',
        search: '',
        league: '',
        position: '',
        age: '',
        sort: 'score',
        page: 1,
        density: saved.density === 'compact' ? 'compact' : 'comfortable',
        shortlist: Array.isArray(saved.shortlist) ? saved.shortlist : [],
        compare: Array.isArray(saved.compare) ? saved.compare : [],
        notes: saved.notes && typeof saved.notes === 'object' ? saved.notes : {},
        collaboration: null,
        drawerPlayerKey: null,
        importedPlayers
    };

    const DOM = {};

    function cacheDOM() {
        [
            'sidebar', 'sidebar-backdrop', 'mobile-menu', 'breadcrumb-label', 'global-search', 'table-search',
            'league-filter', 'position-filter', 'age-filter', 'sort-filter', 'filter-reset', 'result-count',
            'filter-summary', 'player-table-body', 'table-head', 'table-empty', 'table-range', 'pagination',
            'player-nav-count', 'shortlist-nav-count', 'compare-nav-count', 'top-shortlist-count', 'kpi-players',
            'kpi-leagues', 'kpi-priority', 'kpi-shortlist', 'kpi-players-detail', 'kpi-leagues-detail',
            'priority-list', 'coverage-donut', 'coverage-legend', 'donut-total', 'coverage-confidence',
            'signal-grid', 'season-label', 'dashboard-subtitle', 'database-subtitle', 'data-notice',
            'database-provenance', 'database-provenance-title', 'database-provenance-copy',
            'notice-title', 'notice-copy', 'shortlist-board', 'board-summary', 'compare-workspace',
            'compare-subtitle', 'clear-compare', 'data-health-grid', 'source-registry', 'player-drawer',
            'drawer-backdrop', 'drawer-close', 'drawer-content', 'toast-region', 'csv-file', 'csv-dropzone',
            'dashboard-import', 'players-import', 'data-import', 'players-export', 'shortlist-export',
            'download-template', 'data-health-button', 'empty-reset', 'team-nav-count', 'workspace-sync-label',
            'topbar-presence', 'topbar-presence-stack', 'topbar-presence-label', 'user-profile-button',
            'mobile-search-trigger', 'team-runtime-bar', 'team-runtime-title', 'team-runtime-copy',
            'team-runtime-presence', 'team-runtime-action', 'room-select', 'room-toolbar-stats',
            'edit-room-button', 'room-brief-card', 'online-count', 'online-members', 'team-pipeline',
            'room-discussion', 'room-comment-form', 'room-comment-input', 'room-composer-avatar',
            'team-activity', 'assignment-queue', 'team-connection-panel', 'invite-team-button',
            'new-room-button', 'room-dialog', 'room-form', 'room-dialog-title', 'room-dialog-close',
            'room-cancel-button', 'room-submit-button', 'room-form-id', 'room-name', 'room-sport',
            'room-role', 'room-age-range', 'room-budget', 'room-deadline', 'room-brief'
        ].forEach(id => {
            DOM[id] = document.getElementById(id);
        });
        DOM.topbar = document.querySelector('.topbar');
    }

    function persist() {
        Storage.set(CONFIG.storageKey, {
            sport: state.sport,
            view: state.view,
            density: state.density,
            shortlist: state.shortlist,
            compare: state.compare,
            notes: state.notes
        });
    }

    function allPlayers(sport = state.sport) {
        return [
            ...(basePlayers[sport] || []),
            ...state.importedPlayers.filter(player => player.sport === sport)
        ];
    }

    function findPlayer(key) {
        if (!key) return null;
        return [...allPlayers('football'), ...allPlayers('basketball')]
            .find(player => Utils.key(player) === key) || null;
    }

    function currentShortlist() {
        return state.shortlist.map(findPlayer).filter(player => player && player.sport === state.sport);
    }

    function currentCompare() {
        return state.compare.map(findPlayer).filter(player => player && player.sport === state.sport).slice(0, CONFIG.maxCompare);
    }

    function avatarHTML(player, extraClass = '') {
        const [bg, ink] = Utils.avatarTone(player.name);
        return `<span class="player-avatar ${extraClass}" style="--avatar-bg:${bg};--avatar-ink:${ink}">${Utils.escape(Utils.initials(player.name))}</span>`;
    }

    function scoreStyle(score) {
        const tone = Utils.scoreTone(score);
        return `--score-color:${tone.color};--score-soft:${tone.soft}`;
    }

    function statusClass(status) {
        return Utils.slug(status || 'monitor');
    }

    function isShortlisted(player) {
        return state.shortlist.includes(Utils.key(player));
    }

    function isComparing(player) {
        return state.compare.includes(Utils.key(player));
    }

    function filterPlayers() {
        const query = state.search.trim().toLowerCase();
        const players = allPlayers().filter(player => {
            const haystack = `${player.name} ${player.team} ${player.league} ${player.nationality} ${player.position}`.toLowerCase();
            if (query && !haystack.includes(query)) return false;
            if (state.league && player.league !== state.league) return false;
            if (state.position && player.position !== state.position) return false;
            if (state.age === 'u21' && player.age > 20) return false;
            if (state.age === 'u23' && player.age > 22) return false;
            if (state.age === 'prime' && (player.age < 24 || player.age > 28)) return false;
            if (state.age === 'veteran' && player.age < 29) return false;
            return true;
        });

        const sorted = [...players];
        if (state.sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
        else if (state.sort === 'age') sorted.sort((a, b) => a.age - b.age || b.score - a.score);
        else sorted.sort((a, b) => Utils.number(b[state.sort]) - Utils.number(a[state.sort]) || a.name.localeCompare(b.name));
        return sorted;
    }

    function renderNavigation() {
        document.querySelectorAll('[data-view-panel]').forEach(panel => {
            panel.classList.toggle('active', panel.dataset.viewPanel === state.view);
        });
        document.querySelectorAll('.side-nav-item[data-view]').forEach(button => {
            button.classList.toggle('active', button.dataset.view === state.view);
        });
        document.querySelectorAll('.sport-option').forEach(button => {
            button.classList.toggle('active', button.dataset.sport === state.sport);
        });
        DOM['breadcrumb-label'].textContent = VIEW_LABELS[state.view];
        document.title = `${VIEW_LABELS[state.view]} — Solyvra`;
    }

    function updateCounts() {
        const count = allPlayers().length;
        const shortlistCount = currentShortlist().length;
        const compareCount = currentCompare().length;
        DOM['player-nav-count'].textContent = String(count);
        DOM['shortlist-nav-count'].textContent = String(shortlistCount);
        DOM['compare-nav-count'].textContent = String(compareCount);
        DOM['top-shortlist-count'].textContent = String(shortlistCount);
        renderTeamSignals();
    }

    function switchView(view) {
        if (!VIEW_LABELS[view]) return;
        state.view = view;
        renderNavigation();
        renderCurrentView();
        collaborationAPI()?.setPresenceContext(view === 'team' ? 'recruitment room' : view);
        persist();
        closeSidebar();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function switchSport(sport) {
        if (!['football', 'basketball'].includes(sport) || sport === state.sport) return;
        state.sport = sport;
        state.search = '';
        state.league = '';
        state.position = '';
        state.age = '';
        state.page = 1;
        DOM['global-search'].value = '';
        DOM['table-search'].value = '';
        populateFilters();
        renderAll();
        persist();
        showToast(`${sport === 'football' ? 'Football' : 'Basketball'} workspace active`, `${allPlayers().length} profiles ready for review`);
    }

    function renderAll() {
        renderNavigation();
        updateCounts();
        renderDashboard();
        renderCurrentView();
    }

    function renderCurrentView() {
        if (state.view === 'players') renderPlayerDatabase();
        if (state.view === 'shortlist') renderShortlist();
        if (state.view === 'team') renderTeamRoom();
        if (state.view === 'compare') renderCompare();
        if (state.view === 'data') renderDataHub();
    }

    function renderDashboard() {
        const players = allPlayers();
        const leagues = [...new Set(players.map(player => player.league))];
        const priority = players.filter(player => player.score >= 85);
        const sourceMeta = state.sport === 'football' ? PLAYER_DATA : BASKETBALL_DATA;
        const daysOld = Utils.daysOld(sourceMeta.lastUpdated);

        DOM['season-label'].textContent = `${String(sourceMeta.season || 'Current').replace('-', '–')} snapshot`;
        DOM['dashboard-subtitle'].textContent = state.sport === 'football'
            ? 'See the football market clearly. Build evidence-led shortlists without the spreadsheet sprawl.'
            : 'Scout across the NBA, EuroLeague, NCAA D1 and Canadian pathways from one consistent evaluation workspace.';
        DOM['database-subtitle'].textContent = state.sport === 'football'
            ? 'Filter football profiles by league, position, age and recruitment score.'
            : 'Evaluate professional, college and development basketball profiles with sport-specific metrics.';
        DOM['database-provenance'].classList.toggle('demo', state.sport === 'basketball');
        DOM['database-provenance-title'].textContent = state.sport === 'basketball'
            ? 'Fictional workflow demo · synthetic metrics · no live feed'
            : 'Dated football snapshot · verify before decisions';
        DOM['database-provenance-copy'].textContent = state.sport === 'basketball'
            ? 'These profiles demonstrate NBA, EuroLeague, NCAA D1 and Canadian workflows. Import data you are authorized to use for professional evaluation.'
            : `Bundled data was last updated ${Utils.formatDate(sourceMeta.lastUpdated)}. Confirm identity, availability, contracts and current performance with an authorized source.`;
        DOM['kpi-players'].textContent = String(players.length);
        DOM['kpi-leagues'].textContent = String(leagues.length);
        DOM['kpi-priority'].textContent = String(priority.length);
        DOM['kpi-shortlist'].textContent = String(currentShortlist().length);
        DOM['kpi-players-detail'].textContent = `${basePlayers[state.sport].length} bundled · ${players.length - basePlayers[state.sport].length} imported`;
        DOM['kpi-leagues-detail'].textContent = state.sport === 'football' ? 'European & international markets' : 'US, Canada & European pathways';

        if (state.sport === 'basketball') {
            DOM['notice-title'].textContent = 'Demo basketball data — workflow ready, live provider not connected';
            DOM['notice-copy'].textContent = 'League integration and evaluation tools are active. Import licensed or public CSV data before using the numbers professionally.';
        } else {
            DOM['notice-title'].textContent = daysOld === null ? 'Snapshot freshness unknown' : `Football snapshot is ${daysOld.toLocaleString()} days old`;
            DOM['notice-copy'].textContent = `Last updated ${Utils.formatDate(sourceMeta.lastUpdated)} from ${sourceMeta.dataSource}. Verify values, contracts and availability before decisions.`;
        }

        renderPriority(players);
        renderCoverage(players);
        renderSignals(players);
    }

    function renderPriority(players) {
        const top = [...players].sort((a, b) => b.score - a.score || b.potential - a.potential).slice(0, 5);
        DOM['priority-list'].innerHTML = top.map((player, index) => {
            const key = Utils.key(player);
            const primaryMetric = state.sport === 'football'
                ? `<strong>${Utils.currency(player.market_value_eur_m)}</strong><span>Market value</span>`
                : `<strong>${Utils.number(player.points).toFixed(1)}</strong><span>Points / game</span>`;
            const secondaryMetric = state.sport === 'football'
                ? `<strong>${Utils.number(player.xgi_per_90).toFixed(2)}</strong><span>xGI / 90</span>`
                : `<strong>${Utils.number(player.ts_pct).toFixed(1)}%</strong><span>True shooting</span>`;
            return `
                <div class="priority-row">
                    <span class="priority-rank">${String(index + 1).padStart(2, '0')}</span>
                    <button class="player-cell row-player-button" type="button" data-player-key="${Utils.escape(key)}">
                        ${avatarHTML(player)}
                        <span class="player-cell-copy"><strong>${Utils.escape(player.name)}</strong><span>${Utils.escape(player.team)} · ${Utils.escape(player.position)}</span></span>
                    </button>
                    <span class="metric-cell">${primaryMetric}</span>
                    <span class="metric-cell">${secondaryMetric}</span>
                    <span class="score-cell" style="${scoreStyle(player.score)}"><strong>${player.score}</strong><span class="score-bar"><i style="width:${player.score}%"></i></span></span>
                    <button class="row-action" type="button" data-action="toggle-shortlist" data-player-key="${Utils.escape(key)}" aria-label="${isShortlisted(player) ? 'Remove from' : 'Add to'} shortlist">
                        <svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" ${isShortlisted(player) ? 'fill="currentColor"' : ''}/></svg>
                    </button>
                </div>`;
        }).join('');
    }

    function renderCoverage(players) {
        const counts = players.reduce((map, player) => map.set(player.league, (map.get(player.league) || 0) + 1), new Map());
        const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
        const shown = sorted.slice(0, 4);
        const other = sorted.slice(4).reduce((sum, item) => sum + item[1], 0);
        if (other) shown.push(['Other competitions', other]);
        const total = players.length || 1;
        let cursor = 0;
        const stops = shown.map(([name, count], index) => {
            const start = cursor;
            cursor += count / total * 100;
            return `${COLORS[index % COLORS.length]} ${start.toFixed(2)}% ${cursor.toFixed(2)}%`;
        });
        DOM['coverage-donut'].style.background = `conic-gradient(${stops.join(',')})`;
        DOM['donut-total'].textContent = String(players.length);
        DOM['coverage-legend'].innerHTML = shown.map(([name, count], index) => `
            <div class="legend-row" style="--legend-color:${COLORS[index % COLORS.length]}">
                <i></i><span>${Utils.escape(name)}</span><strong>${count}</strong>
            </div>`).join('');
        DOM['coverage-confidence'].textContent = state.sport === 'football' ? 'Dated snapshot' : 'Demo dataset';
    }

    function renderSignals(players) {
        const highestPotential = [...players].sort((a, b) => b.potential - a.potential)[0];
        const mostReady = [...players].sort((a, b) => b.readiness - a.readiness)[0];
        const efficiency = state.sport === 'football'
            ? [...players].sort((a, b) => Utils.number(b.xgi_per_90) - Utils.number(a.xgi_per_90))[0]
            : [...players].sort((a, b) => Utils.number(b.ts_pct) - Utils.number(a.ts_pct))[0];
        const cards = [
            { player: highestPotential, label: 'Future ceiling', metric: highestPotential?.potential, suffix: 'potential', color: '#5267ff', soft: '#edf0ff', icon: '↗' },
            { player: mostReady, label: 'Ready now', metric: mostReady?.readiness, suffix: 'readiness', color: '#1ca889', soft: '#e8f8f4', icon: '✓' },
            { player: efficiency, label: state.sport === 'football' ? 'Output signal' : 'Efficiency signal', metric: efficiency ? (state.sport === 'football' ? Utils.number(efficiency.xgi_per_90).toFixed(2) : `${Utils.number(efficiency.ts_pct).toFixed(1)}%`) : '—', suffix: state.sport === 'football' ? 'xGI / 90' : 'true shooting', color: '#8768ed', soft: '#f2efff', icon: '◎' }
        ];
        DOM['signal-grid'].innerHTML = cards.map(card => card.player ? `
            <button class="signal-card" type="button" data-player-key="${Utils.escape(Utils.key(card.player))}" style="--signal-color:${card.color};--signal-soft:${card.soft}">
                <span class="signal-icon">${card.icon}</span>
                <span class="signal-copy"><span>${Utils.escape(card.label)}</span><strong>${Utils.escape(card.player.name)}</strong><p>${Utils.escape(card.player.team)} · ${Utils.escape(card.player.league)}</p></span>
                <span class="signal-score"><strong>${Utils.escape(card.metric)}</strong><span>${Utils.escape(card.suffix)}</span></span>
            </button>` : '').join('');
    }

    function populateFilters() {
        const players = allPlayers();
        const leagues = [...new Set(players.map(player => player.league))].sort((a, b) => a.localeCompare(b));
        const positions = [...new Set(players.map(player => player.position))].sort((a, b) => a.localeCompare(b));
        DOM['league-filter'].innerHTML = '<option value="">All competitions</option>' + leagues.map(value => `<option value="${Utils.escape(value)}">${Utils.escape(value)}</option>`).join('');
        DOM['position-filter'].innerHTML = '<option value="">All positions</option>' + positions.map(value => `<option value="${Utils.escape(value)}">${Utils.escape(value)}</option>`).join('');
        DOM['league-filter'].value = state.league;
        DOM['position-filter'].value = state.position;
        DOM['age-filter'].value = state.age;
        DOM['sort-filter'].value = state.sort;
    }

    function tableHeadHTML() {
        const sportColumns = state.sport === 'football'
            ? ['Output', 'xGI / 90']
            : ['Production', 'Efficiency'];
        return `
            <span>Player</span><span>Competition</span><span>Age</span><span>Position</span>
            <span>${sportColumns[0]}</span><span>${sportColumns[1]}</span><span>Score</span><span></span>`;
    }

    function renderPlayerDatabase() {
        const filtered = filterPlayers();
        const pageCount = Math.max(1, Math.ceil(filtered.length / CONFIG.pageSize));
        state.page = Math.min(state.page, pageCount);
        const start = (state.page - 1) * CONFIG.pageSize;
        const page = filtered.slice(start, start + CONFIG.pageSize);
        DOM['table-head'].innerHTML = tableHeadHTML();
        DOM['result-count'].textContent = `${filtered.length} player${filtered.length === 1 ? '' : 's'}`;
        DOM['filter-summary'].textContent = `${state.league || 'All competitions'} · ${state.position || 'All positions'}`;
        DOM['table-empty'].classList.toggle('hidden', filtered.length !== 0);
        DOM['player-table-body'].classList.toggle('hidden', filtered.length === 0);

        DOM['player-table-body'].innerHTML = page.map(player => {
            const key = Utils.key(player);
            const output = state.sport === 'football'
                ? `<strong>${Utils.number(player.goals)}G · ${Utils.number(player.assists)}A</strong><small>${Utils.number(player.games)} apps</small>`
                : `<strong>${Utils.number(player.points).toFixed(1)} PTS</strong><small>${Utils.number(player.rebounds).toFixed(1)} REB · ${Utils.number(player.assists).toFixed(1)} AST</small>`;
            const efficiency = state.sport === 'football'
                ? `<strong>${Utils.number(player.xgi_per_90).toFixed(2)}</strong><small>${Utils.number(player.undervaluation_pct) >= 0 ? '+' : ''}${Utils.number(player.undervaluation_pct).toFixed(0)}% value edge</small>`
                : `<strong>${Utils.number(player.ts_pct).toFixed(1)}% TS</strong><small>${Utils.number(player.three_pct).toFixed(1)}% 3PT</small>`;
            return `
                <div class="table-row ${state.density === 'compact' ? 'compact' : ''}" role="row">
                    <div class="table-player">
                        <button class="star-button ${isShortlisted(player) ? 'active' : ''}" type="button" data-action="toggle-shortlist" data-player-key="${Utils.escape(key)}" aria-label="${isShortlisted(player) ? 'Remove from' : 'Add to'} shortlist">
                            <svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg>
                        </button>
                        ${avatarHTML(player)}
                        <button class="player-name-block row-player-button" type="button" data-player-key="${Utils.escape(key)}"><strong>${Utils.escape(player.name)}</strong><span>${Utils.escape(player.team)} · ${Utils.escape(player.nationality)}</span></button>
                    </div>
                    <span class="league-pill" title="${Utils.escape(player.league)}">${Utils.escape(player.league)}</span>
                    <span class="table-metric"><strong>${player.age || '—'}</strong><small>years</small></span>
                    <span class="table-metric"><strong>${Utils.escape(player.position)}</strong><small>${Utils.escape(player.archetype || '')}</small></span>
                    <span class="table-metric">${output}</span>
                    <span class="table-metric">${efficiency}</span>
                    <span class="score-badge" style="${scoreStyle(player.score)}">${player.score}</span>
                    <span class="table-actions">
                        <button class="compare-button ${isComparing(player) ? 'active' : ''}" type="button" data-action="toggle-compare" data-player-key="${Utils.escape(key)}" aria-label="${isComparing(player) ? 'Remove from' : 'Add to'} comparison">
                            <svg viewBox="0 0 24 24"><path d="M7 4v16M17 8v12M3 11v9M21 6v14"/></svg>
                        </button>
                        <button class="row-action" type="button" data-player-key="${Utils.escape(key)}" aria-label="Open ${Utils.escape(player.name)} profile">
                            <svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>
                        </button>
                    </span>
                </div>`;
        }).join('');

        DOM['table-range'].textContent = filtered.length
            ? `Showing ${start + 1}–${Math.min(start + CONFIG.pageSize, filtered.length)} of ${filtered.length}`
            : 'Showing 0 players';
        renderPagination(pageCount);
    }

    function renderPagination(pageCount) {
        if (pageCount <= 1) {
            DOM.pagination.innerHTML = '';
            return;
        }
        const pages = [];
        for (let page = 1; page <= pageCount; page += 1) {
            if (page === 1 || page === pageCount || Math.abs(page - state.page) <= 1) pages.push(page);
        }
        const unique = [...new Set(pages)];
        let previous = 0;
        const buttons = [];
        unique.forEach(page => {
            if (previous && page - previous > 1) buttons.push('<span>…</span>');
            buttons.push(`<button type="button" data-page="${page}" class="${page === state.page ? 'active' : ''}">${page}</button>`);
            previous = page;
        });
        DOM.pagination.innerHTML = `<button type="button" data-page="${state.page - 1}" ${state.page === 1 ? 'disabled' : ''}>←</button>${buttons.join('')}<button type="button" data-page="${state.page + 1}" ${state.page === pageCount ? 'disabled' : ''}>→</button>`;
    }

    function renderShortlist() {
        const players = currentShortlist();
        const averageScore = players.length ? Math.round(players.reduce((sum, player) => sum + player.score, 0) / players.length) : 0;
        const averageAge = players.length ? (players.reduce((sum, player) => sum + player.age, 0) / players.length).toFixed(1) : '—';
        const leagues = new Set(players.map(player => player.league)).size;
        DOM['board-summary'].innerHTML = [
            ['Profiles', players.length], ['Average score', averageScore || '—'], ['Average age', averageAge], ['Competitions', leagues]
        ].map(([label, value]) => `<div class="board-stat"><span>${label}</span><strong>${value}</strong></div>`).join('');

        if (!players.length) {
            DOM['shortlist-board'].innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">☆</div>
                    <h3>Your recruitment board is empty</h3>
                    <p>Shortlist a player from the database to retain notes and decision context.</p>
                    <button type="button" class="button primary" data-view="players">Explore players</button>
                </div>`;
            return;
        }

        DOM['shortlist-board'].innerHTML = players.map(player => {
            const key = Utils.key(player);
            const metrics = state.sport === 'football'
                ? [['Age', player.age], ['xGI / 90', Utils.number(player.xgi_per_90).toFixed(2)], ['Value', Utils.currency(player.market_value_eur_m)]]
                : [['Age', player.age], ['PTS', Utils.number(player.points).toFixed(1)], ['TS%', `${Utils.number(player.ts_pct).toFixed(1)}%`]];
            return `
                <article class="shortlist-card">
                    <div class="shortlist-card-top">
                        <button class="shortlist-player" type="button" data-player-key="${Utils.escape(key)}">
                            ${avatarHTML(player)}
                            <span><strong>${Utils.escape(player.name)}</strong><span>${Utils.escape(player.team)} · ${Utils.escape(player.league)}</span></span>
                        </button>
                        <span class="shortlist-score"><strong>${player.score}</strong><span>score</span></span>
                    </div>
                    <div class="shortlist-metrics">
                        ${metrics.map(([label, value]) => `<div><span>${Utils.escape(label)}</span><strong>${Utils.escape(value)}</strong></div>`).join('')}
                    </div>
                    <div class="shortlist-note">
                        <label for="note-${Utils.escape(Utils.slug(key))}">Scout note</label>
                        <textarea id="note-${Utils.escape(Utils.slug(key))}" data-note-key="${Utils.escape(key)}" maxlength="500" placeholder="Add film, role, medical or recruitment context…">${Utils.escape(state.notes[key] || '')}</textarea>
                    </div>
                    <div class="shortlist-actions">
                        <button type="button" data-action="toggle-compare" data-player-key="${Utils.escape(key)}">${isComparing(player) ? 'Remove comparison' : 'Add to comparison'}</button>
                        <button class="remove-shortlist" type="button" data-action="toggle-shortlist" data-player-key="${Utils.escape(key)}">Remove</button>
                    </div>
                </article>`;
        }).join('');
    }

    function comparisonMetrics() {
        if (state.sport === 'football') {
            return [
                { label: 'Recruitment score', key: 'score', format: value => value },
                { label: 'Potential', key: 'potential', format: value => value, progress: true },
                { label: 'Readiness', key: 'readiness', format: value => value, progress: true },
                { label: 'Age', key: 'age', format: value => value },
                { label: 'Competition', key: 'league', text: true },
                { label: 'Position', key: 'position', text: true },
                { label: 'Goals', key: 'goals', format: value => Utils.number(value) },
                { label: 'Assists', key: 'assists', format: value => Utils.number(value) },
                { label: 'xGI / 90', key: 'xgi_per_90', format: value => Utils.number(value).toFixed(2) },
                { label: 'Market value', key: 'market_value_eur_m', format: Utils.currency },
                { label: 'Value edge', key: 'undervaluation_pct', format: value => `${Utils.number(value) >= 0 ? '+' : ''}${Utils.number(value).toFixed(0)}%` }
            ];
        }
        return [
            { label: 'Recruitment score', key: 'score', format: value => value },
            { label: 'Potential', key: 'potential', format: value => value, progress: true },
            { label: 'Readiness', key: 'readiness', format: value => value, progress: true },
            { label: 'Age', key: 'age', format: value => value },
            { label: 'Competition', key: 'league', text: true },
            { label: 'Position', key: 'position', text: true },
            { label: 'Points / game', key: 'points', format: value => Utils.number(value).toFixed(1) },
            { label: 'Rebounds / game', key: 'rebounds', format: value => Utils.number(value).toFixed(1) },
            { label: 'Assists / game', key: 'assists', format: value => Utils.number(value).toFixed(1) },
            { label: 'True shooting', key: 'ts_pct', format: value => `${Utils.number(value).toFixed(1)}%` },
            { label: '3PT%', key: 'three_pct', format: value => `${Utils.number(value).toFixed(1)}%` }
        ];
    }

    function renderCompare() {
        const players = currentCompare();
        if (!players.length) {
            DOM['compare-workspace'].innerHTML = `
                <div class="compare-empty">
                    <div class="compare-empty-slots"><span class="compare-empty-slot">+</span><span class="compare-empty-slot">+</span><span class="compare-empty-slot">+</span></div>
                    <h3>Build a side-by-side review</h3>
                    <p>Select up to three ${state.sport} players from the database.</p>
                    <button type="button" class="button primary" data-view="players">Choose players</button>
                </div>`;
            return;
        }

        const metrics = comparisonMetrics();
        const header = `
            <div class="compare-label-cell"></div>
            ${players.map(player => `
                <div class="compare-player-cell">
                    <button type="button" data-action="toggle-compare" data-player-key="${Utils.escape(Utils.key(player))}" aria-label="Remove ${Utils.escape(player.name)}">×</button>
                    ${avatarHTML(player)}<strong>${Utils.escape(player.name)}</strong><span>${Utils.escape(player.team)} · ${Utils.escape(player.league)}</span>
                </div>`).join('')}`;
        const rows = metrics.map(metric => {
            const numericValues = metric.text ? [] : players.map(player => Utils.number(player[metric.key], -Infinity));
            const best = numericValues.length ? Math.max(...numericValues) : null;
            return `
                <div class="compare-label-cell">${Utils.escape(metric.label)}</div>
                ${players.map(player => {
                    const raw = player[metric.key];
                    const formatted = metric.text ? Utils.escape(raw || '—') : Utils.escape(metric.format ? metric.format(raw) : raw);
                    const isBest = !metric.text && players.length > 1 && Utils.number(raw, -Infinity) === best;
                    return `<div class="compare-value-cell ${isBest ? 'best' : ''}">${formatted}${metric.progress ? `<span class="compare-progress"><i style="width:${Utils.clamp(Utils.number(raw))}%"></i></span>` : ''}</div>`;
                }).join('')}`;
        }).join('');
        DOM['compare-workspace'].innerHTML = `<div class="compare-grid" style="--compare-count:${players.length}">${header}${rows}</div>`;
    }

    function renderDataHub() {
        const footballDays = Utils.daysOld(typeof PLAYER_DATA !== 'undefined' ? PLAYER_DATA.lastUpdated : null);
        const basketballDays = Utils.daysOld(typeof BASKETBALL_DATA !== 'undefined' ? BASKETBALL_DATA.lastUpdated : null);
        const customCount = state.importedPlayers.length;
        const localBytes = new Blob([JSON.stringify({ state, imports: state.importedPlayers })]).size;
        DOM['data-health-grid'].innerHTML = [
            { label: 'Football snapshot', value: `${basePlayers.football.length} players`, state: 'stale', status: 'Dated', detail: footballDays === null ? 'Freshness unknown' : `${footballDays.toLocaleString()} days since update` },
            { label: 'Basketball integration', value: `${basePlayers.basketball.length} players`, state: 'demo', status: 'Demo', detail: `8 competitions · ${basketballDays ?? '—'} days since demo date` },
            { label: 'Custom records', value: `${customCount} players`, state: 'local', status: 'Local', detail: 'Stored only in this browser' },
            { label: 'Workspace storage', value: localBytes < 1024 ? `${localBytes} B` : `${(localBytes / 1024).toFixed(1)} KB`, state: 'local', status: 'Private', detail: 'No cloud database connected' }
        ].map(card => `
            <div class="health-card">
                <div class="health-card-top"><span>${card.label}</span><span class="health-state ${card.state}">${card.status}</span></div>
                <strong>${card.value}</strong><p>${card.detail}</p>
            </div>`).join('');

        const registry = state.sport === 'football'
            ? [
                { code: 'FD', name: 'Football snapshot', detail: PLAYER_DATA.dataSource, confidence: 'Dated', color: '#5267ff', soft: '#edf0ff' },
                { code: 'VX', name: 'Valuation model', detail: 'Estimated fair values & value edge', confidence: 'Estimated', color: '#8768ed', soft: '#f2efff' },
                { code: 'CSV', name: 'Local imports', detail: `${state.importedPlayers.filter(player => player.sport === 'football').length} football records`, confidence: 'User-owned', color: '#1ca889', soft: '#e8f8f4' }
            ]
            : [
                { code: 'BB', name: 'Basketball demo set', detail: 'NBA, WNBA, G League & Europe', confidence: 'Demo', color: '#ff6f4f', soft: '#fff0eb' },
                { code: 'D1', name: 'Development pathways', detail: 'NCAA D1, CEBL & U SPORTS', confidence: 'Demo', color: '#5267ff', soft: '#edf0ff' },
                { code: 'CSV', name: 'Local imports', detail: `${state.importedPlayers.filter(player => player.sport === 'basketball').length} basketball records`, confidence: 'User-owned', color: '#1ca889', soft: '#e8f8f4' }
            ];
        DOM['source-registry'].innerHTML = registry.map(source => `
            <div class="source-row">
                <span class="source-logo" style="--source-color:${source.color};--source-soft:${source.soft}">${source.code}</span>
                <span class="source-copy"><strong>${Utils.escape(source.name)}</strong><span>${Utils.escape(source.detail)}</span></span>
                <span class="confidence-pill">${Utils.escape(source.confidence)}</span>
            </div>`).join('');
    }

    function collaborationAPI() {
        return window.SolyvraCollaboration || window.ScorviaCollaboration || null;
    }

    function teamSnapshot() {
        if (state.collaboration) return state.collaboration;
        const api = collaborationAPI();
        try { return api?.snapshot() || null; } catch (error) { return null; }
    }

    function activeRecruitmentRoom(snapshot = teamSnapshot()) {
        if (!snapshot?.rooms?.length) return null;
        return snapshot.rooms.find(room => room.id === snapshot.activeRoomId) || snapshot.rooms[0];
    }

    function relativeTime(value) {
        const timestamp = new Date(value).getTime();
        if (!Number.isFinite(timestamp)) return 'just now';
        const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
        if (seconds < 45) return 'just now';
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
        if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
        return Utils.formatDate(value);
    }

    function memberAvatar(member, className = '') {
        const color = /^#[0-9a-f]{6}$/i.test(member?.color || '') ? member.color : '#5267ff';
        return `<span class="member-avatar ${className}" style="--member-color:${color}" title="${Utils.escape(member?.name || 'Team member')}">${Utils.escape(Utils.initials(member?.name))}</span>`;
    }

    function memberFor(snapshot, memberId) {
        return snapshot?.members?.find(member => member.id === memberId) || null;
    }

    function renderTeamSignals() {
        if (!DOM['team-nav-count']) return;
        const snapshot = teamSnapshot();
        const presence = snapshot?.presence?.length ? snapshot.presence : (snapshot?.profile ? [snapshot.profile] : []);
        const profile = snapshot?.profile || { name: 'Local Scout' };
        const count = Math.max(1, presence.length);
        const countTarget = DOM['team-nav-count'].querySelector('span');
        if (countTarget) countTarget.textContent = String(count);
        DOM['topbar-presence-label'].textContent = `${count} live`;
        DOM['topbar-presence-stack'].innerHTML = presence.slice(0, 3).map(member => memberAvatar(member, 'small')).join('');
        DOM['user-profile-button'].textContent = Utils.initials(profile.name);
        DOM['user-profile-button'].title = `${profile.name || 'Local Scout'} · open team profile`;
        const remote = snapshot?.runtime?.mode === 'cloud';
        DOM['workspace-sync-label'].textContent = remote ? 'Remote-live workspace' : 'Local-live workspace';
    }

    function renderRoomBrief(room, entries, comments) {
        if (!room) return '<div class="empty-team-state"><strong>No recruitment room yet</strong><p>Create one to define the decision your team needs to make.</p></div>';
        const deadline = room.deadline ? Utils.formatDate(room.deadline) : 'Open timeline';
        return `
            <div class="room-brief-top">
                <div><span class="sport-tag ${Utils.escape(room.sport)}">${room.sport === 'all' ? 'Multi-sport' : Utils.escape(room.sport)}</span><h2>${Utils.escape(room.name)}</h2></div>
                <span class="room-status"><i></i> Active</span>
            </div>
            <p>${Utils.escape(room.brief || 'Add the decision context, evidence threshold, and constraints for this room.')}</p>
            <div class="brief-facts">
                <div><span>ROLE / NEED</span><strong>${Utils.escape(room.role || 'Not defined')}</strong></div>
                <div><span>AGE / ELIGIBILITY</span><strong>${Utils.escape(room.ageRange || 'Open')}</strong></div>
                <div><span>BUDGET / CONSTRAINT</span><strong>${Utils.escape(room.budget || 'Not set')}</strong></div>
                <div><span>DECISION DATE</span><strong>${Utils.escape(deadline)}</strong></div>
            </div>
            <div class="brief-progress"><span><strong>${entries.length}</strong> candidates</span><span><strong>${comments.length}</strong> room messages</span><span><strong>${entries.filter(entry => entry.assigneeId).length}</strong> assigned</span></div>`;
    }

    function renderPipelineCard(entry, snapshot, room) {
        const player = findPlayer(entry.playerKey) || {
            name: entry.playerName,
            team: entry.team,
            league: entry.league,
            sport: entry.sport,
            id: entry.playerKey.split(':').slice(1).join(':')
        };
        const comments = snapshot.comments.filter(comment => comment.roomId === room.id && comment.subjectType === 'player' && comment.subjectKey === entry.playerKey);
        const assignee = memberFor(snapshot, entry.assigneeId);
        const memberOptions = [`<option value="">Unassigned</option>`, ...snapshot.members.map(member => `<option value="${Utils.escape(member.id)}" ${member.id === entry.assigneeId ? 'selected' : ''}>${Utils.escape(member.name)}</option>`)].join('');
        const stageOptions = snapshot.stages.map(stage => `<option value="${stage.id}" ${stage.id === entry.stage ? 'selected' : ''}>${Utils.escape(stage.label)}</option>`).join('');
        const disabled = snapshot.capabilities.canWrite ? '' : 'disabled';
        return `
            <article class="pipeline-card priority-${Utils.escape(entry.priority)}" draggable="true" data-pipeline-drag="${Utils.escape(entry.playerKey)}" data-room-id="${Utils.escape(room.id)}">
                <div class="pipeline-card-top">
                    <button type="button" class="pipeline-player" data-player-key="${Utils.escape(entry.playerKey)}">
                        ${avatarHTML(player, 'pipeline-avatar')}
                        <span><strong>${Utils.escape(entry.playerName)}</strong><small>${Utils.escape(entry.team || 'Independent')} · ${Utils.escape(entry.league || entry.sport)}</small></span>
                    </button>
                    <button class="pipeline-more" type="button" data-collab-action="remove-player" data-player-key="${Utils.escape(entry.playerKey)}" data-room-id="${Utils.escape(room.id)}" aria-label="Remove ${Utils.escape(entry.playerName)} from room" ${disabled}>×</button>
                </div>
                <div class="pipeline-card-meta"><span class="source-mini">${Utils.escape(entry.confidence || 'Review')}</span><span>${comments.length} comment${comments.length === 1 ? '' : 's'}</span></div>
                <label class="pipeline-field"><span>Stage</span><select data-pipeline-field="stage" data-player-key="${Utils.escape(entry.playerKey)}" data-room-id="${Utils.escape(room.id)}" ${disabled}>${stageOptions}</select></label>
                <label class="pipeline-field"><span>Owner</span><select data-pipeline-field="assigneeId" data-player-key="${Utils.escape(entry.playerKey)}" data-room-id="${Utils.escape(room.id)}" ${disabled}>${memberOptions}</select></label>
                <div class="pipeline-card-footer">
                    <label><span>Due</span><input type="date" value="${Utils.escape(entry.dueAt || '')}" data-pipeline-field="dueAt" data-player-key="${Utils.escape(entry.playerKey)}" data-room-id="${Utils.escape(room.id)}" ${disabled}></label>
                    <span class="assignee-chip">${assignee ? memberAvatar(assignee, 'tiny') : '<i>?</i>'}${Utils.escape(assignee?.name?.split(' ')[0] || 'Assign')}</span>
                </div>
            </article>`;
    }

    function renderPipeline(snapshot, room) {
        if (!room) return '<div class="empty-team-state"><p>Create a room before sharing players.</p></div>';
        const entries = snapshot.pipeline.filter(entry => entry.roomId === room.id);
        return snapshot.stages.map(stage => {
            const stageEntries = entries.filter(entry => entry.stage === stage.id);
            return `
                <section class="pipeline-column stage-${stage.id}" data-drop-stage="${stage.id}" data-room-id="${Utils.escape(room.id)}">
                    <div class="pipeline-column-heading"><span><i></i>${Utils.escape(stage.label)}</span><strong>${stageEntries.length}</strong></div>
                    <p>${Utils.escape(stage.description)}</p>
                    <div class="pipeline-column-list">
                        ${stageEntries.map(entry => renderPipelineCard(entry, snapshot, room)).join('') || `<button type="button" class="empty-stage" data-view="players"><span>＋</span>Add a candidate</button>`}
                    </div>
                </section>`;
        }).join('');
    }

    function renderDiscussion(comments, emptyCopy = 'Start the conversation with evidence, a question, or a clear recommendation.') {
        if (!comments.length) return `<div class="discussion-empty"><span>✦</span><strong>No messages yet</strong><p>${Utils.escape(emptyCopy)}</p></div>`;
        return comments.map(comment => `
            <article class="discussion-message">
                ${memberAvatar({ name: comment.authorName, color: comment.authorColor })}
                <div><div class="message-heading"><strong>${Utils.escape(comment.authorName)}</strong><span>${Utils.escape(comment.authorRole || 'Team member')} · ${Utils.escape(relativeTime(comment.createdAt))}</span></div><p>${Utils.escape(comment.body).replace(/\n/g, '<br>')}</p></div>
            </article>`).join('');
    }

    function renderActivityFeed(activities) {
        if (!activities.length) return '<div class="activity-empty"><span>⌁</span><p>Actions in this room will form a reliable audit trail.</p></div>';
        const icons = { 'player.shared': '+', 'player.removed': '−', 'pipeline.updated': '↗', 'comment.added': '··', 'room.created': '◇', 'room.updated': '✎', 'profile.updated': '•' };
        return activities.map(item => `
            <div class="activity-item">
                <span class="activity-icon type-${Utils.escape(item.type)}">${icons[item.type] || '•'}</span>
                <div><p><strong>${Utils.escape(item.actorName)}</strong> ${Utils.escape(item.detail || item.type)}${item.playerName ? ` <b>${Utils.escape(item.playerName)}</b>` : ''}</p><span>${Utils.escape(relativeTime(item.createdAt))}</span></div>
            </div>`).join('');
    }

    function renderAssignmentQueue(entries, snapshot) {
        const sorted = [...entries].sort((a, b) => {
            if (Boolean(a.assigneeId) !== Boolean(b.assigneeId)) return a.assigneeId ? -1 : 1;
            return String(a.dueAt || '9999').localeCompare(String(b.dueAt || '9999'));
        }).slice(0, 8);
        if (!sorted.length) return '<div class="queue-empty"><span>✓</span><p>Share a player, assign an owner, and set a decision date.</p></div>';
        return sorted.map(entry => {
            const member = memberFor(snapshot, entry.assigneeId);
            const due = entry.dueAt ? Utils.formatDate(entry.dueAt) : 'No deadline';
            const overdue = entry.dueAt && new Date(`${entry.dueAt}T23:59:59`) < new Date();
            return `<button type="button" class="queue-item" data-player-key="${Utils.escape(entry.playerKey)}"><span class="queue-state stage-${entry.stage}"></span><span><strong>${Utils.escape(entry.playerName)}</strong><small>${Utils.escape(member?.name || 'Unassigned')} · <i class="${overdue ? 'overdue' : ''}">${Utils.escape(due)}</i></small></span>${member ? memberAvatar(member, 'tiny') : '<b>→</b>'}</button>`;
        }).join('');
    }

    function profileForm(snapshot) {
        const person = snapshot.profile || { name: 'Local Scout', role: 'Scout', region: '' };
        const options = snapshot.roles.map(role => `<option value="${Utils.escape(role)}" ${person.role === role ? 'selected' : ''}>${Utils.escape(role)}</option>`).join('');
        return `
            <form class="team-profile-form" data-team-profile-form>
                <div class="connection-section-heading"><span>Your identity</span><small>Visible in room messages and activity</small></div>
                <div class="profile-form-grid">
                    <label><span>Display name</span><input name="name" maxlength="60" required value="${Utils.escape(person.name)}"></label>
                    <label><span>Role</span><select name="role">${options}</select></label>
                    <label><span>Region / timezone</span><input name="region" maxlength="60" value="${Utils.escape(person.region || '')}"></label>
                    <button class="button secondary" type="submit">Save profile</button>
                </div>
            </form>`;
    }

    function renderConnectionPanel(snapshot) {
        const runtime = snapshot.runtime || {};
        const configured = runtime.configured;
        let connection;
        if (runtime.mode === 'cloud') {
            const invite = snapshot.capabilities.canInvite ? `
                <form class="invite-form" data-team-invite-form>
                    <label><span>Invite as</span><select name="role"><option value="scout">Scout</option><option value="analyst">Analyst</option><option value="viewer">Viewer</option><option value="admin">Admin</option></select></label>
                    <button class="button primary" type="submit">Create secure invite</button>
                </form>` : '<p class="connection-note">Ask a workspace owner or admin to create invites.</p>';
            connection = `
                <div class="connection-copy"><span class="connection-icon cloud">◎</span><div><span class="panel-kicker">REMOTE TEAM MODE</span><h2>${Utils.escape(runtime.organization?.name || snapshot.workspace.name)} is live</h2><p>Authenticated members share rooms, messages, assignments, activity, and presence across devices. Row-level policies isolate this organization.</p><div class="connection-badges"><span>Encrypted in transit</span><span>RLS protected</span><span>Realtime</span></div></div></div>
                <div class="connection-action">${invite}<button class="text-danger" type="button" data-collab-action="sign-out">Leave remote session</button></div>`;
        } else if (runtime.status === 'workspace-required') {
            connection = `
                <div class="connection-copy"><span class="connection-icon">＋</span><div><span class="panel-kicker">ONE-TIME SETUP</span><h2>Create the remote workspace</h2><p>You are securely signed in. Create the organization named in config.js; it starts with one private recruitment room.</p></div></div>
                <form class="workspace-create-form" data-workspace-create-form><label><span>Workspace name</span><input name="name" maxlength="80" required value="Northstar Project"></label><button class="button primary" type="submit">Create workspace</button></form>`;
        } else if (configured) {
            connection = `
                <div class="connection-copy"><span class="connection-icon">↗</span><div><span class="panel-kicker">OPTIONAL REMOTE SYNC</span><h2>Take this room across devices</h2><p>Local mode remains free and private. Sign in by email only when your team needs a remote workspace; no password or payment details are collected.</p></div></div>
                <form class="cloud-auth-form" data-cloud-auth-form><label><span>Work email</span><input name="email" type="email" autocomplete="email" required placeholder="you@club.com"></label><button class="button primary" type="submit">Email secure link</button><small>${Utils.escape(runtime.message || '')}</small></form>`;
        } else {
            connection = `
                <div class="connection-copy"><span class="connection-icon local">⌁</span><div><span class="panel-kicker">ZERO-COST DEFAULT</span><h2>Local live is already on</h2><p>Open Solyvra in a second tab and changes appear immediately. Nothing is uploaded. When a real team needs remote access, connect your own Supabase free project—no platform bill is required to validate the workflow.</p><div class="connection-badges"><span>No account</span><span>No data upload</span><span>No paid API</span></div></div></div>
                <div class="setup-route"><strong>Remote-ready when you are</strong><span>1. Create a free project</span><span>2. Run the included secure schema</span><span>3. Add two public values to config.js</span><a href="README.md#optional-remote-team-mode" target="_blank" rel="noopener">Open setup guide →</a></div>`;
        }
        DOM['team-connection-panel'].innerHTML = `<div class="connection-main">${connection}</div>${profileForm(snapshot)}`;
    }

    function renderTeamRoom() {
        if (!DOM['team-pipeline']) return;
        const snapshot = teamSnapshot();
        if (!snapshot) {
            DOM['team-pipeline'].innerHTML = '<div class="team-loading"><span></span><p>Opening the team workspace…</p></div>';
            return;
        }
        const room = activeRecruitmentRoom(snapshot);
        const entries = room ? snapshot.pipeline.filter(entry => entry.roomId === room.id) : [];
        const comments = room ? snapshot.comments.filter(comment => comment.roomId === room.id && comment.subjectType === 'room' && comment.subjectKey === room.id) : [];
        const activity = room ? snapshot.activities.filter(item => item.roomId === room.id).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 16) : [];
        const presence = snapshot.presence?.length ? snapshot.presence : [snapshot.profile];
        const runtime = snapshot.runtime || {};

        DOM['team-runtime-title'].textContent = runtime.mode === 'cloud' ? 'Remote live' : 'Local live';
        DOM['team-runtime-copy'].textContent = runtime.message || (runtime.mode === 'cloud' ? 'Securely synced across devices' : 'Changes sync across open tabs');
        DOM['team-runtime-bar'].classList.toggle('cloud-mode', runtime.mode === 'cloud');
        DOM['team-runtime-presence'].innerHTML = `${presence.slice(0, 4).map(member => memberAvatar(member, 'small')).join('')}<span>${presence.length} active now</span>`;
        DOM['room-select'].innerHTML = snapshot.rooms.map(item => `<option value="${Utils.escape(item.id)}" ${room?.id === item.id ? 'selected' : ''}>${Utils.escape(item.name)}</option>`).join('');
        DOM['room-select'].disabled = !snapshot.rooms.length;
        DOM['new-room-button'].disabled = !snapshot.capabilities.canManageRooms;
        DOM['edit-room-button'].disabled = !room || !snapshot.capabilities.canManageRooms;
        DOM['room-toolbar-stats'].innerHTML = `<span><strong>${entries.length}</strong> candidates</span><span><strong>${entries.filter(entry => entry.stage === 'priority' || entry.stage === 'contact').length}</strong> decision-ready</span><span><strong>${entries.filter(entry => entry.assigneeId).length}</strong> assigned</span>`;
        DOM['room-brief-card'].innerHTML = renderRoomBrief(room, entries, comments);
        DOM['online-count'].textContent = `${presence.length} online`;
        DOM['online-members'].innerHTML = presence.map(member => `<div class="online-member">${memberAvatar(member)}<span><strong>${Utils.escape(member.name)}</strong><small>${Utils.escape(member.role || 'Team member')} · ${Utils.escape(member.context || 'workspace')}</small></span><i></i></div>`).join('');
        DOM['team-pipeline'].innerHTML = renderPipeline(snapshot, room);
        DOM['room-discussion'].innerHTML = renderDiscussion(comments);
        DOM['team-activity'].innerHTML = renderActivityFeed(activity);
        DOM['assignment-queue'].innerHTML = renderAssignmentQueue(entries, snapshot);
        DOM['room-composer-avatar'].textContent = Utils.initials(snapshot.profile?.name);
        DOM['room-composer-avatar'].style.setProperty('--member-color', snapshot.profile?.color || '#5267ff');
        DOM['room-comment-input'].disabled = !snapshot.capabilities.canWrite;
        DOM['room-comment-input'].placeholder = snapshot.capabilities.canWrite ? 'Share an observation, question, or decision context…' : 'Viewer access is read-only';
        DOM['room-comment-form'].querySelector('button[type="submit"]').disabled = !snapshot.capabilities.canWrite;
        renderConnectionPanel(snapshot);
        bindPipelineDragAndDrop();
    }

    function renderDrawerTeam(player) {
        const snapshot = teamSnapshot();
        if (!snapshot) return '<section class="drawer-section team-drawer-section"><h3>Team decision</h3><p class="drawer-team-empty">Team workspace is loading…</p></section>';
        const room = activeRecruitmentRoom(snapshot);
        if (!room) return '<section class="drawer-section team-drawer-section"><h3>Team decision</h3><p class="drawer-team-empty">Create a recruitment room before sharing this player.</p></section>';
        const key = Utils.key(player);
        const entry = snapshot.pipeline.find(item => item.roomId === room.id && item.playerKey === key);
        const comments = snapshot.comments.filter(comment => comment.roomId === room.id && comment.subjectType === 'player' && comment.subjectKey === key);
        const stageOptions = snapshot.stages.map(stage => `<option value="${stage.id}" ${entry?.stage === stage.id ? 'selected' : ''}>${Utils.escape(stage.label)}</option>`).join('');
        const memberOptions = [`<option value="">Unassigned</option>`, ...snapshot.members.map(member => `<option value="${Utils.escape(member.id)}" ${entry?.assigneeId === member.id ? 'selected' : ''}>${Utils.escape(member.name)}</option>`)].join('');
        const disabled = snapshot.capabilities.canWrite ? '' : 'disabled';
        const decision = entry ? `
            <div class="drawer-team-controls">
                <label><span>Stage</span><select data-pipeline-field="stage" data-player-key="${Utils.escape(key)}" data-room-id="${Utils.escape(room.id)}" ${disabled}>${stageOptions}</select></label>
                <label><span>Owner</span><select data-pipeline-field="assigneeId" data-player-key="${Utils.escape(key)}" data-room-id="${Utils.escape(room.id)}" ${disabled}>${memberOptions}</select></label>
                <label><span>Due</span><input type="date" value="${Utils.escape(entry.dueAt || '')}" data-pipeline-field="dueAt" data-player-key="${Utils.escape(key)}" data-room-id="${Utils.escape(room.id)}" ${disabled}></label>
                <label><span>Priority</span><select data-pipeline-field="priority" data-player-key="${Utils.escape(key)}" data-room-id="${Utils.escape(room.id)}" ${disabled}><option value="monitor" ${entry.priority === 'monitor' ? 'selected' : ''}>Monitor</option><option value="normal" ${entry.priority === 'normal' ? 'selected' : ''}>Normal</option><option value="high" ${entry.priority === 'high' ? 'selected' : ''}>High</option><option value="urgent" ${entry.priority === 'urgent' ? 'selected' : ''}>Urgent</option></select></label>
            </div>
            <button class="drawer-remove-team" type="button" data-collab-action="remove-player" data-player-key="${Utils.escape(key)}" data-room-id="${Utils.escape(room.id)}" ${disabled}>Remove from this room</button>` : `
            <div class="share-player-card"><span>PRIVATE UNTIL YOU SHARE</span><p>Add this profile reference and minimal source context to <strong>${Utils.escape(room.name)}</strong>. Your private note and imported dataset stay on this device.</p><button class="button primary" type="button" data-collab-action="share-player" data-player-key="${Utils.escape(key)}" ${disabled}>Share with room <span>→</span></button></div>`;
        return `
            <section class="drawer-section team-drawer-section">
                <div class="drawer-team-heading"><div><span class="shared-label">TEAM-VISIBLE</span><h3>Decision workspace</h3></div><small>${Utils.escape(room.name)}</small></div>
                ${decision}
            </section>
            <section class="drawer-section player-discussion-section">
                <div class="drawer-team-heading"><div><span class="shared-label">LIVE THREAD</span><h3>Player discussion</h3></div><small>${comments.length} message${comments.length === 1 ? '' : 's'}</small></div>
                <div class="drawer-discussion-list">${renderDiscussion(comments, 'Share evidence or ask the team a player-specific question.')}</div>
                ${entry ? `<form class="drawer-comment-form" data-drawer-comment-form data-player-key="${Utils.escape(key)}"><textarea name="body" maxlength="1200" rows="2" placeholder="${snapshot.capabilities.canWrite ? `Message the room about ${Utils.escape(player.name)}…` : 'Viewer access is read-only'}" required ${disabled}></textarea><button type="submit" ${disabled}>Send <span>↗</span></button></form>` : '<p class="drawer-team-empty">Share this player with the room to start a team-visible discussion.</p>'}
            </section>`;
    }

    function playerProfileMetrics(player) {
        if (player.sport === 'football') {
            return [
                ['Goals', Utils.number(player.goals)], ['Assists', Utils.number(player.assists)], ['xGI / 90', Utils.number(player.xgi_per_90).toFixed(2)],
                ['Games', Utils.number(player.games)], ['Market value', Utils.currency(player.market_value_eur_m)], ['Value edge', `${Utils.number(player.undervaluation_pct) >= 0 ? '+' : ''}${Utils.number(player.undervaluation_pct).toFixed(0)}%`]
            ];
        }
        return [
            ['Points', Utils.number(player.points).toFixed(1)], ['Rebounds', Utils.number(player.rebounds).toFixed(1)], ['Assists', Utils.number(player.assists).toFixed(1)],
            ['True shooting', `${Utils.number(player.ts_pct).toFixed(1)}%`], ['3PT', `${Utils.number(player.three_pct).toFixed(1)}%`], ['Usage', `${Utils.number(player.usage_pct).toFixed(1)}%`]
        ];
    }

    function playerTraits(player) {
        if (player.sport === 'football') {
            const output = Utils.clamp(45 + Utils.number(player.xgi_per_90) * 48);
            const value = Utils.clamp(50 + Math.log2(1 + Math.max(0, Utils.number(player.undervaluation_pct))) * 7);
            const availability = Utils.clamp(55 + Utils.number(player.games) * 1.7);
            return [['Performance', Math.round(output), '#5267ff'], ['Value signal', Math.round(value), '#1ca889'], ['Availability', Math.round(availability), '#8768ed'], ['Potential', player.potential, '#ff6f4f']];
        }
        const defense = Utils.clamp(52 + Utils.number(player.steals) * 10 + Utils.number(player.blocks) * 7);
        const creation = Utils.clamp(50 + Utils.number(player.assists) * 5.5);
        const efficiency = Utils.clamp(Utils.number(player.ts_pct, 50) * 1.35);
        return [['Creation', Math.round(creation), '#5267ff'], ['Defensive event rate', Math.round(defense), '#1ca889'], ['Scoring efficiency', Math.round(efficiency), '#8768ed'], ['Potential', player.potential, '#ff6f4f']];
    }

    function openPlayerDrawer(key) {
        const player = findPlayer(key);
        if (!player) return;
        state.drawerPlayerKey = key;
        collaborationAPI()?.setPresenceContext(`reviewing ${player.name}`);
        const metrics = playerProfileMetrics(player);
        const traits = playerTraits(player);
        DOM['drawer-content'].innerHTML = `
            <div class="drawer-hero">
                <div class="drawer-identity">
                    ${avatarHTML(player)}
                    <div><h2>${Utils.escape(player.name)}</h2><p>${Utils.escape(player.team)} · ${Utils.escape(player.league)}</p></div>
                </div>
                <div class="drawer-badges"><span>${Utils.escape(player.positionLabel || player.position)}</span><span>${player.age || '—'} years</span><span>${Utils.escape(player.nationality)}</span><span>${Utils.escape(player.archetype || 'Player profile')}</span></div>
                <div class="drawer-actions">
                    <button class="button primary" type="button" data-action="toggle-shortlist" data-player-key="${Utils.escape(key)}">${isShortlisted(player) ? 'Remove shortlist' : 'Add to shortlist'}</button>
                    <button class="button secondary" type="button" data-action="toggle-compare" data-player-key="${Utils.escape(key)}">${isComparing(player) ? 'Remove comparison' : 'Compare player'}</button>
                </div>
            </div>
            <div class="drawer-score-grid">
                <div class="drawer-score"><strong>${player.score}</strong><span>Recruitment score</span></div>
                <div class="drawer-score"><strong>${player.potential}</strong><span>Potential</span></div>
                <div class="drawer-score"><strong>${player.readiness}</strong><span>Readiness</span></div>
            </div>
            <section class="drawer-section"><h3>Performance snapshot</h3><div class="metric-grid">${metrics.map(([label, value]) => `<div class="profile-metric"><span>${Utils.escape(label)}</span><strong>${Utils.escape(value)}</strong></div>`).join('')}</div></section>
            <section class="drawer-section"><h3>Scouting signals</h3><div class="trait-list">${traits.map(([label, value, color]) => `<div class="trait-row"><span>${Utils.escape(label)}</span><span class="trait-track" style="--trait-color:${color}"><i style="width:${Utils.clamp(value)}%"></i></span><strong>${value}</strong></div>`).join('')}</div></section>
            ${renderDrawerTeam(player)}
            <section class="drawer-section private-note-section"><div class="drawer-team-heading"><div><span class="private-label">PRIVATE · THIS DEVICE</span><h3>Personal scout note</h3></div></div><textarea class="drawer-note" data-note-key="${Utils.escape(key)}" maxlength="500" placeholder="Add private film, role, or follow-up context…">${Utils.escape(state.notes[key] || '')}</textarea><div class="note-helper"><span>Never shared with the room automatically</span><button type="button" data-save-note="${Utils.escape(key)}">Save note</button></div></section>
            <section class="drawer-section"><h3>Data provenance</h3><div class="metric-grid"><div class="profile-metric"><span>Source</span><strong>${Utils.escape(player.source)}</strong></div><div class="profile-metric"><span>Updated</span><strong>${Utils.escape(Utils.formatDate(player.updatedAt))}</strong></div><div class="profile-metric"><span>Confidence</span><strong>${Utils.escape(player.confidence || 'Estimated')}</strong></div></div></section>`;
        DOM['player-drawer'].classList.add('open');
        DOM['drawer-backdrop'].classList.add('open');
        DOM['player-drawer'].setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
    }

    function closePlayerDrawer() {
        DOM['player-drawer'].classList.remove('open');
        DOM['drawer-backdrop'].classList.remove('open');
        DOM['player-drawer'].setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
        state.drawerPlayerKey = null;
        collaborationAPI()?.setPresenceContext(state.view === 'team' ? 'recruitment room' : state.view);
    }

    function toggleShortlist(key) {
        const player = findPlayer(key);
        if (!player) return;
        const index = state.shortlist.indexOf(key);
        if (index >= 0) {
            state.shortlist.splice(index, 1);
            showToast('Removed from shortlist', player.name);
        } else {
            state.shortlist.push(key);
            showToast('Added to shortlist', `${player.name} is on your recruitment board`);
        }
        persist();
        updateCounts();
        renderDashboard();
        renderCurrentView();
        if (DOM['player-drawer'].classList.contains('open')) openPlayerDrawer(key);
    }

    function toggleCompare(key) {
        const player = findPlayer(key);
        if (!player) return;
        const index = state.compare.indexOf(key);
        if (index >= 0) {
            state.compare.splice(index, 1);
            showToast('Removed from comparison', player.name);
        } else {
            const currentKeys = currentCompare().map(Utils.key);
            if (currentKeys.length >= CONFIG.maxCompare) {
                showToast('Comparison is full', 'Remove one player before adding another');
                return;
            }
            state.compare.push(key);
            showToast('Added to comparison', `${player.name} · ${currentKeys.length + 1} of ${CONFIG.maxCompare}`);
        }
        persist();
        updateCounts();
        renderCurrentView();
        if (DOM['player-drawer'].classList.contains('open')) openPlayerDrawer(key);
    }

    function saveNote(key, value) {
        const trimmed = String(value || '').slice(0, 500);
        if (trimmed) state.notes[key] = trimmed;
        else delete state.notes[key];
        persist();
    }

    function showToast(title, message) {
        const toast = document.createElement('div');
        toast.className = 'toast';
        toast.innerHTML = `<span class="toast-icon">✓</span><span><strong>${Utils.escape(title)}</strong><span>${Utils.escape(message)}</span></span><button type="button" aria-label="Dismiss">×</button>`;
        toast.querySelector('button').addEventListener('click', () => toast.remove());
        DOM['toast-region'].appendChild(toast);
        setTimeout(() => toast.remove(), 3800);
    }

    function openSidebar() {
        DOM.sidebar.classList.add('open');
        DOM['sidebar-backdrop'].classList.add('open');
    }

    function closeSidebar() {
        DOM.sidebar.classList.remove('open');
        DOM['sidebar-backdrop'].classList.remove('open');
    }

    function resetFilters() {
        state.search = '';
        state.league = '';
        state.position = '';
        state.age = '';
        state.sort = 'score';
        state.page = 1;
        DOM['global-search'].value = '';
        DOM['table-search'].value = '';
        populateFilters();
        renderPlayerDatabase();
    }

    function parseCSV(text) {
        const rows = [];
        let row = [];
        let field = '';
        let quoted = false;
        for (let index = 0; index < text.length; index += 1) {
            const char = text[index];
            const next = text[index + 1];
            if (char === '"' && quoted && next === '"') {
                field += '"';
                index += 1;
            } else if (char === '"') {
                quoted = !quoted;
            } else if (char === ',' && !quoted) {
                row.push(field.trim());
                field = '';
            } else if ((char === '\n' || char === '\r') && !quoted) {
                if (char === '\r' && next === '\n') index += 1;
                row.push(field.trim());
                if (row.some(value => value !== '')) rows.push(row);
                row = [];
                field = '';
            } else {
                field += char;
            }
        }
        row.push(field.trim());
        if (row.some(value => value !== '')) rows.push(row);
        if (rows.length < 2) return [];
        const headers = rows[0].map(header => header.toLowerCase().trim().replace(/[\s-]+/g, '_'));
        return rows.slice(1).map(values => headers.reduce((record, header, index) => {
            record[header] = values[index] ?? '';
            return record;
        }, {}));
    }

    async function importCSV(file) {
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
            showToast('File is too large', 'Use a CSV smaller than 5 MB');
            return;
        }
        try {
            const records = parseCSV(await file.text());
            const valid = records.filter(record => record.name && record.team && (record.league || record.competition) && record.position);
            if (!valid.length) {
                showToast('No valid player rows', 'Required: name, team, league and position');
                return;
            }
            const normalized = valid.map((record, index) => normalizeImportedPlayer(record, state.importedPlayers.length + index));
            const existingKeys = new Set(state.importedPlayers.map(Utils.key));
            normalized.forEach(player => {
                if (!existingKeys.has(Utils.key(player))) state.importedPlayers.push(player);
            });
            const stored = Storage.set(CONFIG.importsKey, state.importedPlayers);
            if (!stored) {
                showToast('Browser storage is full', 'Export or remove existing local records');
                return;
            }
            state.sport = normalized[0].sport;
            populateFilters();
            renderAll();
            switchView('players');
            showToast('CSV import complete', `${normalized.length} ${normalized[0].sport} profiles added locally`);
        } catch (error) {
            showToast('Import failed', 'Check the CSV format and try again');
        } finally {
            DOM['csv-file'].value = '';
        }
    }

    function csvCell(value) {
        const string = String(value ?? '');
        return `"${string.replace(/"/g, '""')}"`;
    }

    function exportPlayers(players, filename) {
        if (!players.length) {
            showToast('Nothing to export', 'Add or filter players first');
            return;
        }
        const columns = state.sport === 'football'
            ? ['name', 'team', 'league', 'age', 'nationality', 'position', 'score', 'potential', 'readiness', 'goals', 'assists', 'xgi_per_90', 'market_value_eur_m', 'undervaluation_pct', 'source']
            : ['name', 'team', 'league', 'age', 'nationality', 'position', 'score', 'potential', 'readiness', 'points', 'rebounds', 'assists', 'steals', 'blocks', 'fg_pct', 'three_pct', 'ts_pct', 'source'];
        const csv = [columns.join(','), ...players.map(player => columns.map(column => csvCell(player[column])).join(','))].join('\n');
        downloadBlob(csv, `${filename}.csv`, 'text/csv;charset=utf-8');
        showToast('Export ready', `${players.length} profiles exported as CSV`);
    }

    function downloadBlob(content, filename, type) {
        const url = URL.createObjectURL(new Blob([content], { type }));
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 500);
    }

    function downloadTemplate() {
        const header = 'name,team,league,age,nationality,position,sport,score,potential,readiness,season';
        const example = state.sport === 'football'
            ? 'Example Player,Example FC,Premier League,22,Canada,M,football,82,88,76,2025-26'
            : 'Example Player,Toronto Example,CEBL,22,Canada,G,basketball,82,88,76,2025';
        downloadBlob(`${header}\n${example}\n`, 'solyvra-player-import-template.csv', 'text/csv;charset=utf-8');
    }

    async function runCollaboration(action, successTitle, successMessage) {
        try {
            await action();
            if (successTitle) showToast(successTitle, successMessage || 'The room is up to date');
            return true;
        } catch (error) {
            showToast('Team update failed', error?.message || 'Try again');
            return false;
        }
    }

    function playerSharePayload(player, roomId) {
        return {
            roomId,
            playerKey: Utils.key(player),
            playerName: player.name,
            sport: player.sport,
            team: player.team,
            league: player.league,
            source: player.source,
            confidence: player.confidence
        };
    }

    function openRoomDialog(room = null) {
        DOM['room-form'].reset();
        DOM['room-form-id'].value = room?.id || '';
        DOM['room-name'].value = room?.name || '';
        DOM['room-sport'].value = room?.sport || state.sport;
        DOM['room-role'].value = room?.role || '';
        DOM['room-age-range'].value = room?.ageRange || '';
        DOM['room-budget'].value = room?.budget || '';
        DOM['room-deadline'].value = room?.deadline || '';
        DOM['room-brief'].value = room?.brief || '';
        DOM['room-dialog-title'].textContent = room ? 'Edit recruitment room' : 'Create a recruitment room';
        DOM['room-submit-button'].textContent = room ? 'Save room' : 'Create room';
        if (typeof DOM['room-dialog'].showModal === 'function') DOM['room-dialog'].showModal();
        else DOM['room-dialog'].setAttribute('open', '');
        setTimeout(() => DOM['room-name'].focus(), 40);
    }

    function closeRoomDialog() {
        if (typeof DOM['room-dialog'].close === 'function') DOM['room-dialog'].close();
        else DOM['room-dialog'].removeAttribute('open');
    }

    function copyText(value) {
        if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
        const input = document.createElement('textarea');
        input.value = value;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
        return Promise.resolve();
    }

    function scrollToConnection() {
        DOM['team-connection-panel'].scrollIntoView({ behavior: 'smooth', block: 'center' });
        DOM['team-connection-panel'].classList.add('attention');
        setTimeout(() => DOM['team-connection-panel'].classList.remove('attention'), 1100);
    }

    function bindPipelineDragAndDrop() {
        document.querySelectorAll('[data-pipeline-drag]').forEach(card => {
            card.addEventListener('dragstart', event => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', JSON.stringify({
                    playerKey: card.dataset.pipelineDrag,
                    roomId: card.dataset.roomId
                }));
                card.classList.add('dragging');
            });
            card.addEventListener('dragend', () => card.classList.remove('dragging'));
        });
        document.querySelectorAll('[data-drop-stage]').forEach(column => {
            column.addEventListener('dragover', event => {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                column.classList.add('drag-over');
            });
            column.addEventListener('dragleave', event => {
                if (!column.contains(event.relatedTarget)) column.classList.remove('drag-over');
            });
            column.addEventListener('drop', event => {
                event.preventDefault();
                column.classList.remove('drag-over');
                try {
                    const data = JSON.parse(event.dataTransfer.getData('text/plain'));
                    if (!data.playerKey || data.roomId !== column.dataset.roomId) return;
                    runCollaboration(
                        () => collaborationAPI().updatePipeline(data.roomId, data.playerKey, { stage: column.dataset.dropStage }),
                        'Player moved',
                        `Now in ${column.querySelector('.pipeline-column-heading span')?.textContent.trim() || 'the next stage'}`
                    );
                } catch (error) { /* unrelated drag payload */ }
            });
        });
    }

    function initCollaboration() {
        const api = collaborationAPI();
        if (!api) return;
        api.subscribe((snapshot, reason) => {
            state.collaboration = snapshot;
            renderTeamSignals();
            if (state.view === 'team') renderTeamRoom();
            if (state.drawerPlayerKey && ['player-shared', 'player-removed', 'pipeline-updated', 'comment-added', 'cloud-refresh', 'cloud-synced'].includes(reason)) {
                openPlayerDrawer(state.drawerPlayerKey);
            }
        });
        api.init().then(snapshot => {
            state.collaboration = snapshot;
            renderTeamSignals();
            if (state.view === 'team') renderTeamRoom();
        }).catch(error => showToast('Team room unavailable', error?.message || 'The personal workspace is still ready'));
    }

    function bindEvents() {
        document.addEventListener('click', event => {
            const viewButton = event.target.closest('[data-view]');
            if (viewButton && viewButton.dataset.view) {
                event.preventDefault();
                switchView(viewButton.dataset.view);
                return;
            }

            const sportButton = event.target.closest('[data-sport]');
            if (sportButton) {
                switchSport(sportButton.dataset.sport);
                return;
            }

            const actionButton = event.target.closest('[data-action]');
            if (actionButton) {
                event.stopPropagation();
                const key = actionButton.dataset.playerKey;
                if (actionButton.dataset.action === 'toggle-shortlist') toggleShortlist(key);
                if (actionButton.dataset.action === 'toggle-compare') toggleCompare(key);
                return;
            }

            const collaborationButton = event.target.closest('[data-collab-action]');
            if (collaborationButton) {
                event.preventDefault();
                event.stopPropagation();
                const action = collaborationButton.dataset.collabAction;
                const playerKey = collaborationButton.dataset.playerKey;
                const roomId = collaborationButton.dataset.roomId || activeRecruitmentRoom()?.id;
                if (action === 'share-player') {
                    const player = findPlayer(playerKey);
                    if (player && roomId) runCollaboration(
                        () => collaborationAPI().sharePlayer(playerSharePayload(player, roomId)),
                        'Shared with recruitment room',
                        `${player.name} is now team-visible`
                    );
                }
                if (action === 'remove-player' && roomId && playerKey) {
                    const player = findPlayer(playerKey);
                    runCollaboration(
                        () => collaborationAPI().removePlayer(roomId, playerKey),
                        'Removed from room',
                        player?.name || 'Candidate removed'
                    );
                }
                if (action === 'sign-out') runCollaboration(
                    () => collaborationAPI().signOut(),
                    'Remote session closed',
                    'Local live mode is still available'
                );
                return;
            }

            const playerButton = event.target.closest('button[data-player-key]');
            if (playerButton) {
                openPlayerDrawer(playerButton.dataset.playerKey);
                return;
            }

            const pageButton = event.target.closest('[data-page]');
            if (pageButton && !pageButton.disabled) {
                state.page = Utils.number(pageButton.dataset.page, 1);
                renderPlayerDatabase();
                document.getElementById('view-players').scrollIntoView({ behavior: 'smooth', block: 'start' });
                return;
            }

            const densityButton = event.target.closest('[data-density]');
            if (densityButton) {
                state.density = densityButton.dataset.density;
                document.querySelectorAll('[data-density]').forEach(button => button.classList.toggle('active', button === densityButton));
                renderPlayerDatabase();
                persist();
                return;
            }

            const saveButton = event.target.closest('[data-save-note]');
            if (saveButton) {
                const input = DOM['drawer-content'].querySelector(`[data-note-key="${CSS.escape(saveButton.dataset.saveNote)}"]`);
                if (input) saveNote(saveButton.dataset.saveNote, input.value);
                showToast('Scout note saved', 'Available in this local workspace');
            }
        });

        const applySearch = Utils.debounce(value => {
            state.search = value;
            state.page = 1;
            if (state.view !== 'players') switchView('players');
            else renderPlayerDatabase();
        });

        DOM['global-search'].addEventListener('input', event => {
            DOM['table-search'].value = event.target.value;
            applySearch(event.target.value);
        });
        DOM['table-search'].addEventListener('input', event => {
            DOM['global-search'].value = event.target.value;
            state.search = event.target.value;
            state.page = 1;
            renderPlayerDatabase();
        });
        DOM['league-filter'].addEventListener('change', event => { state.league = event.target.value; state.page = 1; renderPlayerDatabase(); });
        DOM['position-filter'].addEventListener('change', event => { state.position = event.target.value; state.page = 1; renderPlayerDatabase(); });
        DOM['age-filter'].addEventListener('change', event => { state.age = event.target.value; state.page = 1; renderPlayerDatabase(); });
        DOM['sort-filter'].addEventListener('change', event => { state.sort = event.target.value; state.page = 1; renderPlayerDatabase(); });
        DOM['filter-reset'].addEventListener('click', resetFilters);
        DOM['empty-reset'].addEventListener('click', resetFilters);

        DOM['mobile-menu'].addEventListener('click', openSidebar);
        DOM['mobile-search-trigger'].addEventListener('click', () => {
            DOM.topbar.classList.toggle('search-open');
            if (DOM.topbar.classList.contains('search-open')) setTimeout(() => DOM['global-search'].focus(), 30);
        });
        DOM['sidebar-backdrop'].addEventListener('click', closeSidebar);
        DOM['drawer-close'].addEventListener('click', closePlayerDrawer);
        DOM['drawer-backdrop'].addEventListener('click', closePlayerDrawer);
        DOM['data-health-button'].addEventListener('click', () => switchView('data'));
        DOM['clear-compare'].addEventListener('click', () => {
            const currentKeys = new Set(currentCompare().map(Utils.key));
            state.compare = state.compare.filter(key => !currentKeys.has(key));
            persist();
            updateCounts();
            renderCompare();
            showToast('Comparison cleared', `${state.sport} review reset`);
        });

        ['dashboard-import', 'players-import', 'data-import', 'csv-dropzone'].forEach(id => DOM[id].addEventListener('click', () => DOM['csv-file'].click()));
        DOM['csv-file'].addEventListener('change', event => importCSV(event.target.files[0]));
        DOM['csv-dropzone'].addEventListener('dragover', event => { event.preventDefault(); DOM['csv-dropzone'].classList.add('dragover'); });
        DOM['csv-dropzone'].addEventListener('dragleave', () => DOM['csv-dropzone'].classList.remove('dragover'));
        DOM['csv-dropzone'].addEventListener('drop', event => {
            event.preventDefault();
            DOM['csv-dropzone'].classList.remove('dragover');
            importCSV(event.dataTransfer.files[0]);
        });
        DOM['players-export'].addEventListener('click', () => exportPlayers(filterPlayers(), `solyvra-${state.sport}-database`));
        DOM['shortlist-export'].addEventListener('click', () => exportPlayers(currentShortlist(), `solyvra-${state.sport}-shortlist`));
        DOM['download-template'].addEventListener('click', downloadTemplate);

        DOM['new-room-button'].addEventListener('click', () => openRoomDialog());
        DOM['edit-room-button'].addEventListener('click', () => openRoomDialog(activeRecruitmentRoom()));
        DOM['room-dialog-close'].addEventListener('click', closeRoomDialog);
        DOM['room-cancel-button'].addEventListener('click', closeRoomDialog);
        DOM['room-dialog'].addEventListener('click', event => {
            if (event.target === DOM['room-dialog']) closeRoomDialog();
        });
        DOM['invite-team-button'].addEventListener('click', scrollToConnection);
        DOM['team-runtime-action'].addEventListener('click', scrollToConnection);
        DOM['room-select'].addEventListener('change', event => collaborationAPI()?.setActiveRoom(event.target.value));

        DOM['room-form'].addEventListener('submit', async event => {
            event.preventDefault();
            const payload = {
                name: DOM['room-name'].value,
                sport: DOM['room-sport'].value,
                role: DOM['room-role'].value,
                ageRange: DOM['room-age-range'].value,
                budget: DOM['room-budget'].value,
                deadline: DOM['room-deadline'].value,
                brief: DOM['room-brief'].value
            };
            const roomId = DOM['room-form-id'].value;
            const success = await runCollaboration(
                () => roomId ? collaborationAPI().updateRoom(roomId, payload) : collaborationAPI().createRoom(payload),
                roomId ? 'Recruitment brief updated' : 'Recruitment room created',
                payload.name
            );
            if (success) closeRoomDialog();
        });

        DOM['room-comment-form'].addEventListener('submit', async event => {
            event.preventDefault();
            const room = activeRecruitmentRoom();
            if (!room) return;
            const body = DOM['room-comment-input'].value;
            const success = await runCollaboration(
                () => collaborationAPI().addComment({ roomId: room.id, subjectType: 'room', subjectKey: room.id, body }),
                'Message posted',
                `Shared with ${room.name}`
            );
            if (success) DOM['room-comment-input'].value = '';
        });

        document.addEventListener('input', event => {
            const note = event.target.closest('[data-note-key]');
            if (note) saveNote(note.dataset.noteKey, note.value);
        });

        document.addEventListener('change', event => {
            const field = event.target.closest('[data-pipeline-field]');
            if (!field) return;
            const changes = { [field.dataset.pipelineField]: field.value };
            runCollaboration(
                () => collaborationAPI().updatePipeline(field.dataset.roomId, field.dataset.playerKey, changes),
                'Decision updated',
                'The room can see this change'
            );
        });

        document.addEventListener('submit', async event => {
            const drawerForm = event.target.closest('[data-drawer-comment-form]');
            if (drawerForm) {
                event.preventDefault();
                const room = activeRecruitmentRoom();
                const player = findPlayer(drawerForm.dataset.playerKey);
                if (!room || !player) return;
                const body = new FormData(drawerForm).get('body');
                const success = await runCollaboration(
                    () => collaborationAPI().addComment({ roomId: room.id, subjectType: 'player', subjectKey: Utils.key(player), playerName: player.name, body }),
                    'Player thread updated',
                    `Shared with ${room.name}`
                );
                if (success) drawerForm.reset();
                return;
            }

            const profileForm = event.target.closest('[data-team-profile-form]');
            if (profileForm) {
                event.preventDefault();
                const data = new FormData(profileForm);
                await runCollaboration(
                    () => collaborationAPI().updateProfile({ name: data.get('name'), role: data.get('role'), region: data.get('region') }),
                    'Team identity saved',
                    'Your future activity uses this profile'
                );
                return;
            }

            const authForm = event.target.closest('[data-cloud-auth-form]');
            if (authForm) {
                event.preventDefault();
                const email = new FormData(authForm).get('email');
                await runCollaboration(() => collaborationAPI().signIn(email), 'Check your inbox', 'Open the secure sign-in link in this browser');
                return;
            }

            const workspaceForm = event.target.closest('[data-workspace-create-form]');
            if (workspaceForm) {
                event.preventDefault();
                const name = new FormData(workspaceForm).get('name');
                await runCollaboration(() => collaborationAPI().createWorkspace(name), 'Remote workspace created', `${name} is live`);
                return;
            }

            const inviteForm = event.target.closest('[data-team-invite-form]');
            if (inviteForm) {
                event.preventDefault();
                try {
                    const role = new FormData(inviteForm).get('role');
                    const link = await collaborationAPI().createInvite(role);
                    await copyText(link);
                    showToast('Secure invite copied', `The ${role} link expires in seven days`);
                } catch (error) {
                    showToast('Invite failed', error?.message || 'Try again');
                }
            }
        });

        document.addEventListener('keydown', event => {
            const tag = document.activeElement?.tagName;
            const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);
            if (event.key === '/' && !typing) {
                event.preventDefault();
                DOM['global-search'].focus();
                DOM.topbar.classList.add('search-open');
            }
            if (event.key === 'Escape') {
                closePlayerDrawer();
                closeSidebar();
                DOM.topbar.classList.remove('search-open');
            }
        });
    }

    function registerServiceWorker() {
        if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
            navigator.serviceWorker.register('/sw.js').catch(() => {});
        }
    }

    function init() {
        cacheDOM();
        const initialView = new URLSearchParams(window.location.search).get('view');
        if (VIEW_LABELS[initialView]) state.view = initialView;
        populateFilters();
        bindEvents();
        renderAll();
        initCollaboration();
        document.querySelectorAll('[data-density]').forEach(button => button.classList.toggle('active', button.dataset.density === state.density));
        registerServiceWorker();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
