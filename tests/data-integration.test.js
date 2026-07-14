import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadScriptData(path, variableName) {
    const source = fs.readFileSync(path, 'utf8')
        .replace(`const ${variableName} =`, `globalThis.${variableName} =`)
        .replace(/if \(typeof module[\s\S]*$/m, '');
    const context = {};
    vm.createContext(context);
    vm.runInContext(source, context);
    return context[variableName];
}

const basketball = loadScriptData('data/basketball_data.js', 'BASKETBALL_DATA');
const football = loadScriptData('data/player_data.js', 'PLAYER_DATA');

describe('Scorvia multi-sport datasets', () => {
    it('covers the requested basketball pathways', () => {
        const leagues = new Set(basketball.leagues.map(league => league.name));
        ['NBA', 'EuroLeague', 'NCAA D1', 'CEBL', 'U SPORTS', 'WNBA', 'NBA G League']
            .forEach(league => assert.ok(leagues.has(league), `${league} should be registered`));
    });

    it('labels basketball records as demo data', () => {
        assert.equal(basketball.dataStatus, 'demo');
        assert.match(basketball.dataSource, /demo/i);
    });

    it('uses unique basketball IDs and required scouting fields', () => {
        const ids = new Set();
        basketball.players.forEach(player => {
            assert.ok(player.id && player.name && player.team && player.league && player.position);
            assert.ok(Number.isFinite(player.age));
            assert.ok(Number.isFinite(player.impact));
            assert.ok(!ids.has(player.id), `duplicate basketball ID: ${player.id}`);
            ids.add(player.id);
        });
    });

    it('keeps the football snapshot date and source visible', () => {
        assert.ok(football.lastUpdated);
        assert.ok(football.dataSource);
        assert.ok(football.season);
    });
});
