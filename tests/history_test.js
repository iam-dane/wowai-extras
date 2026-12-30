// Runs History.lua next to WoW AI's real WoWAI.lua (see wowai.js). A /reload is a new game that
// gets the saved variables of the one before.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const luaparse = require('luaparse');
const wowai = require('./wowai');
const { ADDON, read, clean } = wowai;

const GAME = `
DONE = {}
C_QuestLog = { GetAllCompletedQuestIDs = function() local t = {}; for i, id in ipairs(DONE) do t[i] = id end; return t end,
  GetNumQuestLogEntries = function() return 0 end }
date = function() return "2026-12-29 20:00" end
function SAVED(v) if type(v) ~= "table" then return type(v) == "string" and string.format("%q", v) or tostring(v) end
  local s = "{"; for k, x in pairs(v) do s = s .. "[" .. SAVED(k) .. "]=" .. SAVED(x) .. "," end; return s .. "}" end`;
const start = (done, saved = 'nil', more = '') => wowai.start({ files: ['Bags.lua', 'Quests.lua', 'History.lua', 'Commands.lua'], stub: GAME,
  before: `DONE = ${done}; WoWAIExtrasDB = ${saved}; ${more}` });
const logout = (vm) => { vm.run('STUB.FireEvent("PLAYER_LOGOUT")'); return vm.get('SAVED(WoWAIExtrasDB)'); };
const context = (vm) => vm.get('WoWAI.GameContext()');
const line = (vm) => (context(vm).match(/^.*(?:ompleted).*$/m) || [''])[0];
const status = (vm) => { vm.run('STUB.prints = {}; SlashCmdList.WOWAIEXTRAS("quests")'); return vm.get('table.concat(STUB.prints, "|")'); };
const ids = (vm, who) => vm.get(`table.concat(WoWAIExtrasDB.completed["${who}"].quests, ",")`);
const ME = 'Testchar on Test Realm';

test('History.lua is valid Lua 5.1', () => { luaparse.parse(read(ADDON, 'History.lua'), { luaVersion: '5.1' }); });

test('an evening: the file, and what was completed since, are always the whole list', () => {
  let vm = start('{ 30, 5, 12 }');
  assert.match(line(vm), /^Completed quests: not in the history file yet/);
  assert.match(status(vm), /3 quests completed\. The file for the agent has none yet: type \/reload once\./);
  let file = logout(vm);
  assert.equal(ids(vm, ME), '5,12,30');

  vm = start('{ 30, 5, 12 }', file);
  assert.equal(line(vm), '');
  vm.run('DONE = { 30, 5, 5155, 12 }');
  assert.equal(line(vm), 'Quests completed since the history file was saved (ids): 5155');
  vm.run('DONE = { 30, 5, 5155, 12, 5157 }');
  assert.equal(line(vm), 'Quests completed since the history file was saved (ids): 5155,5157');
  assert.equal(line(vm), 'Quests completed since the history file was saved (ids): 5155,5157'); // keeping them doesn't count as saved
  assert.match(status(vm), /5 quests completed\. 2 of them since .* \(2026-12-29 20:00\)/);
  clean(vm);

  // a crash: nothing was written, so the next login has the old file
  vm = start('{ 30, 5, 5155, 12, 5157 }', file);
  assert.match(line(vm), /: 5155,5157$/);

  file = logout(vm);
  vm = start('{ 30, 5, 5155, 12, 5157 }', file);
  assert.equal(line(vm), '');
  assert.equal(ids(vm, ME), '5,12,30,5155,5157');
  clean(vm);
});

test('it reaches the bridge with a message, under the character it belongs to', () => {
  const vm = start('{ 1, 2 }', `{ completed = { ["${ME}"] = { saved = "x", count = 1, quests = { "1" } } } }`);
  vm.run('DONE = { 1, 2, 9 }'); // after the details went out with the hello
  wowai.say(vm, 'hello');
  assert.match(vm.get('(WoWAIDB.outbox.ctx or "")'), new RegExp(Buffer.from('saved (ids): 2,9').toString('hex'), 'i'));
  assert.match(context(vm), new RegExp(`^Character: ${ME}`, 'm'));
  clean(vm);
});

test('other characters keep theirs', () => {
  const vm = start('{ 7 }', '{ completed = { ["Alt on Test Realm"] = { saved = "x", count = 2, quests = { "1,2" } } } }');
  logout(vm);
  assert.equal(ids(vm, 'Alt on Test Realm'), '1,2');
  assert.equal(ids(vm, ME), '7');
});

test('many: short lines in the file, a short and honest line to the agent', () => {
  const many = '(function() local t = {}; for i = 1, 1000 do t[i] = 90000 + i end; return t end)()';
  let vm = start(many);
  const file = logout(vm);
  assert.equal(vm.get(`#WoWAIExtrasDB.completed["${ME}"].quests`), '17');
  assert.equal(vm.get(`#WoWAIExtrasDB.completed["${ME}"].quests[1] < 500`), 'true');
  assert.equal(ids(vm, ME).split(',').length, 1000);
  assert.equal(line(start(many, file)), '');
  vm = start(many, `{ completed = { ["${ME}"] = { saved = "x", count = 1, quests = { "90001" } } } }`);
  const text = line(vm);
  const listed = text.match(/ids\): ([\d,]+) and (\d+) more not listed; a \/reload/);
  assert.equal(listed[1].split(',').length + Number(listed[2]), 999);
  assert.ok(text.length < 330, text);
});

test('no answer from the game: the saved list stays, and nothing is claimed', () => {
  const saved = `{ completed = { ["${ME}"] = { saved = "x", count = 2, quests = { "1,2" } } } }`;
  let vm = start('{}', saved);
  assert.equal(line(vm), '');
  assert.match(status(vm), /gives no list/);
  logout(vm);
  assert.equal(ids(vm, ME), '1,2');
  clean(vm);
  vm = start('{}', saved, 'C_QuestLog.GetAllCompletedQuestIDs = nil');
  assert.match(context(vm), /^Game: /);
  assert.equal(ids(vm, ME), '1,2');
  assert.notEqual(vm.get('#ERRORS'), '0');
});
