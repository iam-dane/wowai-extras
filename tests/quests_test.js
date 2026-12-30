// Runs Quests.lua next to WoW AI's real WoWAI.lua (see wowai.js), with a few made-up quests, and
// with Quest Completist's real data if it is installed (QUESTCOMPLETIST_DIR for another copy).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const luaparse = require('luaparse');
const wowai = require('./wowai');
const { WOWAI, ADDON, LIMIT, read, sent, outbox, say, clean } = wowai;

const QC = process.env.QUESTCOMPLETIST_DIR || path.join(WOWAI, '..', 'QuestCompletist');

// A level 60 orc shaman in Felwood. FLAGGED: what the game says is done; LOG: what is in the log.
const GAME = `
FLAGGED, LOG, ZONE, MAP = {}, {}, "Felwood", 1448
C_QuestLog = {
  IsQuestFlaggedCompleted = function(id) return FLAGGED[id] == true end,
  GetLogIndexForQuestID = function(id) return LOG[id] end,
  GetNumQuestLogEntries = function() return 0 end,
}
C_Map = {
  GetBestMapForUnit = function() return MAP end,
  GetMapInfo = function(id) return { name = "map " .. id, parentMapID = ({ [9001] = 1448, [1448] = 1414 })[id] or 0 } end,
  GetPlayerMapPosition = function() end,
}
function GetRealZoneText() return ZONE end
function UnitFactionGroup() return "Horde", "Horde" end
function UnitRace() return "Orc", "Orc" end
function UnitClass() return "Shaman", "SHAMAN" end
function UnitLevel() return 60 end
bit = { band = function(a, b)
  local r, p = 0, 1
  while a > 0 and b > 0 do
    if a % 2 == 1 and b % 2 == 1 then r = r + p end
    a, b, p = math.floor(a / 2), math.floor(b / 2), p * 2
  end
  return r
end }`;
const BITS = `
qcFactionBits = { ALLIANCE = 1, HORDE = 2, NEUTRAL = 4 }
qcRaceBits = { ORC = 2, TROLL = 128 }
qcClassBits = { SHAMAN = 64, MAGE = 128 }
qcCharacterCompletions = {}`;
const DATA = `${BITS}
qcQuestCategories = { { 361, "Felwood" }, { 17, "The Barrens" }, { 28, "Western Plaguelands" }, { 139, "Eastern Plaguelands" },
  { 718, "Wailing Caverns" }, { -82, "Shaman" }, { 1, "City of Dalaran" }, { 2, "City of Dalaran" } }
qcAreaIDToCategoryID = { [1448] = 361, [1413] = 17 }
qcQuestDatabase = {
  [1] = { "Done One", 50, 361, 1, 3, 0, 8191 }, [2] = { "Chain", 51, 361, 1, 2, 0, 0 }, [3] = { "Chain", 52, 361, 1, 2, 0, 0 },
  [4] = { "Left One", 54, 361, 1, 3, 0, 8191 }, [5] = { "Again", 53, 361, 2, 3, 0, 8191 }, [6] = { "Feast", 0, 361, 1, 3, 0, 0 },
  [7] = { "Smithing", 55, 361, 1, 3, 0, 0 }, [8] = { "Alliance Only", 55, 361, 1, 1, 0, 0 }, [9] = { "Troll Only", 55, 361, 1, 2, 128, 0 },
  [10] = { "Mage Only", 55, 361, 1, 2, 0, 128 }, [11] = { "Gone", 55, 361, 1, 3, 0, 0 }, [12] = { "Other Choice", 55, 361, 1, 3, 0, 0 },
  [14] = { "Again", 53, 361, 2, 3, 0, 8191 }, [13] = { "Carried", 56, 361, 1, 3, 0, 0 },
  [20] = { "Barrens Quest", 12, 17, 1, 2, 0, 0 }, [21] = { "Cavern Quest", 18, 718, 1, 2, 0, 0 }, [22] = { "Totem", 10, -82, 1, 2, 0, 64 },
  [23] = { "Dalaran A", 40, 1, 1, 3, 0, 0 }, [24] = { "Dalaran B", 41, 2, 1, 3, 0, 0 },
}
qcQuestHoliday, qcQuestProfession, qcUnavailableQuests = { [6] = 2 }, { [7] = 2 }, { [11] = 1 }
qcCharacterCompletions = { [1] = 1, [12] = 1, [5] = 1 }
FLAGGED = { true, true, true }
LOG = { [13] = 4 }`;
const start = ({ data = DATA, ...rest } = {}) => wowai.start({ files: ['Bags.lua', 'Quests.lua'], stub: GAME, setup: data, ...rest });
const expand = (vm, text) => vm.get(`(WoWAI.ExpandLinks(${JSON.stringify(text)}))`);
const zones = (vm, text) => [...expand(vm, text).matchAll(/--- My quests: (.*?) ---/g)].map((m) => m[1]);
const LEFT = 'Not done (level; r = repeatable, e = only during an event, p = needs a profession; some need an earlier quest first): ';

test('Quests.lua is valid Lua 5.1', () => { luaparse.parse(read(ADDON, 'Quests.lua'), { luaVersion: '5.1' }); });

test('the zone the player is in: done by the game, not by ticks; only what this character could do', () => {
  const vm = start();
  say(vm, "#quests what's left here?");
  const want = "#quests what's left here?\n\n--- My quests: Felwood ---\nIn my quest log: Carried (56)\n"
    + LEFT + 'Feast (e); Again (53r) x2; Left One (54); Smithing (55p)\nDone: Done One; Chain x2\n'
    + "Not listed: 1 that Quest Completist ticks but the game doesn't count as done, mostly closed by another choice.";
  assert.deepEqual(sent(vm), [want]);
  assert.equal(outbox(vm), want);
  clean(vm);
});

test('another zone: by name, words, part of a name, class; several at once', () => {
  const vm = start();
  for (const [text, want] of [
    ['#quests:barrens?', ['The Barrens']], ['#quests:the barrens what is left', ['The Barrens']], ['#Quest:Felwood, ok?', ['Felwood']],
    ['#quests:western plaguelands now', ['Western Plaguelands']], ['#quests:western-plaguelands', ['Western Plaguelands']], ['(#quests:eastern)', ['Eastern Plaguelands']],
    ['#quests:shaman', ['Shaman']], ['#quests:barrens and #quests:felwood', ['The Barrens', 'Felwood']], ['#quests #quests:felwood', ['Felwood']],
    ['#quests: what is left?', ['Felwood']], ['left, #quests?', ['Felwood']],
  ]) assert.deepEqual(zones(vm, text), want, text);
  assert.match(expand(vm, '#quests:dalaran'), /Dalaran A \(40\); Dalaran B \(41\)\nDone: none$/);
  clean(vm);
});

test('a zone that isn\'t known, or could be two: said in the message', () => {
  const vm = start();
  assert.match(expand(vm, '#quests:plaguelands'), /\(Quests not attached: "plaguelands" could be Western Plaguelands, Eastern Plaguelands\.\)$/);
  assert.match(expand(vm, '#quests:nowhere x'), /\(Quests not attached: there is no zone "nowhere" in Quest Completist\.\)$/);
  vm.run('ZONE, MAP = "Limbo", 7');
  assert.match(expand(vm, '#quests'), /\(Quests not attached: Quest Completist has no list for Limbo\.\)$/);
  clean(vm);
});

test('where the player is: a dungeon by its name, a cave by the map around it', () => {
  const vm = start();
  vm.run('ZONE, MAP = "Wailing Caverns", 1413');
  assert.deepEqual(zones(vm, '#quests'), ['Wailing Caverns']);
  vm.run('ZONE, MAP = "Some Cave", 9001');
  assert.deepEqual(zones(vm, '#quests'), ['Felwood']);
});

test('other messages are untouched, and nothing is read', () => {
  const vm = start({ data: `${DATA}\nC_QuestLog.IsQuestFlaggedCompleted = function() error("read") end` });
  for (const text of ['my quests', '#questsy', '#questing', 'see x.com/#quests', '# quests', '#', '|Hquest:1:50|h[Done One]|h?'])
    assert.ok(!/My quests|Linked quests|not attached/.test(expand(vm, text)), text);
  clean(vm);
});

test('linked quests, also without Quest Completist', () => {
  const text = '#quests |cffffff00|Hquest:1:50|h[Done One]|h|r |Hquest:4:54|h[Left One]|h |Hquest:13|h[Carried]|h |Hquest:1:50|h[Done One]|h?';
  const want = '\n\n--- Linked quests ---\n[Done One] done\n[Left One] not done\n[Carried] in my quest log';
  assert.ok(expand(start(), text).includes(`${want}\n\n--- My quests: Felwood ---`));
  const without = start({ data: 'FLAGGED = { true }; LOG = { [13] = 1 }' });
  assert.ok(expand(without, text).endsWith(want));
  assert.match(expand(without, '#quests hm'), /\(Quests not attached: that needs the Quest Completist add-on, except for quests linked in the message\.\)$/);
  clean(without);
});

test('too long: done gives way first, then the quests furthest from the player\'s level; counted, never over', () => {
  const many = (done, left) => `${BITS}
    qcQuestCategories, qcAreaIDToCategoryID, qcQuestDatabase = { { 361, "Felwood" } }, {}, {}
    for i = 1, ${done} do qcQuestDatabase[i] = { "Задание сделано " .. i, i % 60 + 1, 361, 1, 3, 0, 0 }; FLAGGED[i] = true end
    for i = 1, ${left} do qcQuestDatabase[1000 + i] = { "Осталось " .. i, i % 60 + 1, 361, 1, 3, 0, 0 } end`;
  for (const [d, l] of [[100, 20], [10, 200], [100, 200]]) {
    const vm = start({ data: many(d, l) });
    for (let pad = 0; pad < 2900; pad += 97) {
      const text = expand(vm, '#quests ' + 'x'.repeat(pad));
      assert.ok(Buffer.byteLength(text) <= LIMIT, `${Buffer.byteLength(text)}`);
      const [, left, done] = text.match(/first\): (.*)\nDone: (.*)$/) || [];
      if (left === undefined) { assert.match(text, /no room|x$/); continue; }
      const missing = (s) => Number((s.match(/shortened to fit: (\d+) more/) || [0, 0])[1]);
      assert.equal((left.match(/Осталось/g) || []).length + missing(left), l);
      assert.equal((done.match(/сделано/g) || []).length + missing(done), d);
      if (missing(left)) assert.ok(!left.includes('(1)') && (!/Осталось/.test(left) || l < 60 || left.includes('(60)')), left);
    }
    say(vm, '#quests now?');
    assert.equal(sent(vm).length, 1);
    clean(vm);
  }
});

test('with #bags: both, within the limit', () => {
  const vm = start({ data: `${DATA}
    NUM_TOTAL_EQUIPPED_BAG_SLOTS = 0
    C_Container = { GetContainerNumSlots = function() return 1 end, GetContainerNumFreeSlots = function() return 1, 0 end, GetContainerItemInfo = function() end }` });
  assert.match(expand(vm, '#bags #quests hi'), /--- My bags ---\n1 of 1 slots free\nNo items\.\n\n--- My quests: Felwood ---/);
  clean(vm);
});

test('an error: the message goes out, and says so', () => {
  const vm = start({ data: `${DATA}\nC_QuestLog.IsQuestFlaggedCompleted = nil` });
  say(vm, '#quests hm');
  assert.deepEqual(sent(vm), ["#quests hm\n\n(Quests not attached: they couldn't be read.)"]);
  assert.equal(vm.get('#ERRORS'), '1');
});

test('a WoW AI without ExpandLinks: said, and nothing touched', () => {
  const vm = start({ connected: false, before: 'WoWAI.ExpandLinks = nil' });
  assert.equal(vm.get('WoWAI.ExpandLinks'), 'nil');
  assert.match(vm.get('table.concat(STUB.prints, "|")'), /#quests doesn't work with this version/);
});

test('Quest Completist\'s real data: every zone, within the limit', { skip: !fs.existsSync(path.join(QC, 'Forever', 'qcQuestData.lua')) && 'Quest Completist not found' }, () => {
  const vm = start({ data: BITS });
  vm.run('qcLocalize = setmetatable({}, { __index = function(_, k) return k end })');
  for (const f of ['qcQuest.lua', 'qcQuestData.lua', 'qcUnavailableQuests.lua']) vm.run(read(QC, 'Forever', f));
  vm.run('for id in pairs(qcQuestDatabase) do if id % 2 == 0 then FLAGGED[id] = true end end');
  const names = new Set(vm.get('(function() local t = {}; for _, c in ipairs(qcQuestCategories) do t[#t + 1] = c[2] end; return table.concat(t, "|") end)()').split('|'));
  assert.ok(names.size > 100);
  for (const name of names) {
    const text = expand(vm, `#quests:${name}`);
    assert.ok(text.includes(`--- My quests: ${name} ---`), text);
    assert.ok(Buffer.byteLength(text) <= LIMIT);
  }
  assert.deepEqual(zones(vm, '#quests what is left?'), ['Felwood']);
  assert.deepEqual(zones(vm, '#quests:hyjal'), ['Mount Hyjal']);
  clean(vm);
});
