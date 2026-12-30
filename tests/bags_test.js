// Runs Bags.lua next to WoW AI's real WoWAI.lua, read from the installed addon (WOWAI_DIR for
// another copy), so that sending, drafts and waiting for the bridge are the real thing. The game
// is played by WoW AI's own test stub (wowai_stub.lua), and the bags by BAGS below.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const luaparse = require('luaparse');
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const WOWAI = process.env.WOWAI_DIR || 'C:/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/WoWAI';
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/^\uFEFF/, '');
const BAGS_LUA = read(__dirname, '..', 'WoWAI_Extras', 'Bags.lua');
const LIMIT = 2900; // Codec.MAX_PAYLOAD - 300

// C_Container over BAGS[bag] = { size, family, [slot] = { name, count, quality, quest info } }.
// Any other function of it is an error: this addon only reads.
const CONTAINER = `
NUM_TOTAL_EQUIPPED_BAG_SLOTS = 5
BAGS, ERRORS = { [0] = { size = 16 } }, {}
function geterrorhandler() return function(e) table.insert(ERRORS, tostring(e)) end end
C_Container = setmetatable({
  GetContainerNumSlots = function(b) return BAGS[b] and BAGS[b].size or 0 end,
  GetContainerNumFreeSlots = function(b) return 0, BAGS[b].family or 0 end,
  GetContainerItemInfo = function(b, s)
    local i = BAGS[b][s]
    if i then return { itemID = 7, itemName = i[1], stackCount = i[2], quality = i[3], hyperlink = i.link or ("|cffffffff|Hitem:7|h[" .. i[1] .. "]|h|r") } end
  end,
  GetContainerItemQuestInfo = function(b, s) return BAGS[b][s][4] or { isQuestItem = false, isActive = false } end,
}, { __index = function(_, k) error("C_Container." .. k .. " used") end })`;

function start({ connected = true, bags = '', before = '' } = {}) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const run = (code, name = 'WoWAI') => {
    if (lauxlib.luaL_loadstring(L, to_luastring(code)) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    lua.lua_pushstring(L, to_luastring(name));
    if (lua.lua_pcall(L, 1, 0, 0) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  };
  const get = (expr) => {
    run(`RESULT = tostring(${expr})`);
    lua.lua_getglobal(L, to_luastring('RESULT'));
    const s = to_jsstring(lua.lua_tostring(L, -1));
    lua.lua_pop(L, 1);
    return s;
  };
  run(read(__dirname, 'wowai_stub.lua'));
  run(CONTAINER);
  for (const f of ['Codec.lua', 'Inbox.lua', 'Skin.lua', 'WoWAI.lua']) run(read(WOWAI, f));
  run('WoWAI_Inbox = nil'); // the installed one has the player's last replies
  if (before) run(before);
  run(BAGS_LUA, 'WoWAI_Extras');
  run('STUB.FireEvent("ADDON_LOADED", "WoWAI"); STUB.FireEvent("PLAYER_LOGIN")');
  run(bags);
  const vm = { run, get };
  if (connected) {
    run('STUB.RunTimers()');
    connect(vm);
  }
  return vm;
}
function connect(vm) {
  vm.run('STUB.onLoadAddOn = function() WoWAI_SlotData = { now = time(), cwd = "", replies = {} } end; STUB.now = STUB.now + 6; STUB.Tick()');
  assert.equal(vm.get('WoWAI.IsConnected()'), 'true');
}
const CHAT = 'WoWAIDB.chats[1]';
// The texts sent so far, as the chat has them.
const sent = (vm) => {
  vm.run(`local t = {}; for _, m in ipairs(${CHAT}.history) do if m.role == "user" then t[#t + 1] = m.text end end; SENT = table.concat(t, "\\1")`);
  const s = vm.get('SENT');
  return s ? s.split('\x01') : [];
};
// What left for the bridge, from the record WoW AI keeps of it.
const outbox = (vm) => Buffer.from(vm.get('WoWAIDB.outbox.text'), 'hex').toString('utf8');
const say = (vm, text) => vm.run(`SlashCmdList.WOWAI(${JSON.stringify(text)})`);
const clean = (vm) => assert.equal(vm.get('table.concat(ERRORS, "|")'), '');

test('Bags.lua is valid Lua 5.1, and only reads', () => {
  luaparse.parse(BAGS_LUA, { luaVersion: '5.1' });
  const used = [...BAGS_LUA.matchAll(/C_Container\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)].filter((n) => !/^Get/.test(n)), []);
});

test('items by quality, stacks merged across bags, quest items marked', () => {
  const vm = start({ bags: `
    BAGS[0] = { size = 16, { "Linen Cloth", 20, 1 }, { "Broken Fang", 5, 0 }, { "Fine Longsword", 1, 2 }, { "Gnoll Paw", 3, 1, { isQuestItem = true, isActive = true } } }
    BAGS[2] = { size = 6, [4] = { "Linen Cloth", 7, 1 }, [6] = { "Odd Letter", 1, 1, { isQuestItem = false, questID = 12, isActive = false } } }` });
  say(vm, '#bags what can I delete?');
  const want = '#bags what can I delete?\n\n--- My bags ---\n16 of 22 slots free\nPoor: Broken Fang x5\n'
    + 'Common: Gnoll Paw x3 [quest]; Linen Cloth x27; Odd Letter [quest]\nUncommon: Fine Longsword';
  assert.deepEqual(sent(vm), [want]);
  assert.equal(outbox(vm), want);
  clean(vm);
});

test('empty bags, and free slots in a bag for certain items', () => {
  const vm = start({ bags: 'BAGS[1] = { size = 8, family = 1 }' });
  say(vm, 'room? #bags');
  assert.deepEqual(sent(vm), ['room? #bags\n\n--- My bags ---\n24 of 24 slots free (8 of them only for certain items)\nNo items.']);
});

test('names: the link\'s with its suffix, the item\'s without one, its number without either; and no quality', () => {
  const vm = start({ bags: `BAGS[0] = { size = 3, { "Cape", 1, 2, link = "|cff1eff00|Hitem:7|h[Cape of the Bear]|h|r" },
    { "Cape", 1, 2, link = "" }, { "", 1, nil, link = "" } }` });
  say(vm, '#bags');
  assert.match(sent(vm)[0], /0 of 3 slots free\nUncommon: Cape; Cape of the Bear\nOther: item 7$/);
});

test('the trigger: a word of its own, one or many bags, any case', () => {
  const vm = start();
  const has = (text) => vm.get(`(WoWAI.ExpandLinks(${JSON.stringify(text)}))`).includes('--- My bags ---');
  for (const text of ['#bags', '#bag', '#BAGS hi', 'is there room (#Bags)?', 'look:\n#bags, please']) assert.ok(has(text), text);
  for (const text of ['bags', 'my bags are full', '#bagsy', '#baggage', 'see x.com/#bags', '# bags', '#']) assert.ok(!has(text), text);
});

test('a message without #bags is as before, and the bags aren\'t even read', () => {
  const vm = start({ bags: 'C_Container = setmetatable({}, { __index = function() error("read") end })' });
  say(vm, 'what is in my bags?');
  assert.deepEqual(sent(vm), ['what is in my bags?']);
  assert.equal(vm.get('#STUB.prints'), '0');
  clean(vm);
});

test('full bags over the limit: cut between items from the best down, counted, and still sent', () => {
  const vm = start({ bags: `
    for b = 0, 4 do BAGS[b] = { size = 20 }; for s = 1, 20 do
      BAGS[b][s] = { "Тяжёлый предмет " .. (b * 20 + s), 1, b } end end` });
  for (let pad = 0; pad < 40; pad++) {
    const question = '#bags ' + 'x'.repeat(pad);
    const text = vm.get(`(WoWAI.ExpandLinks("${question}"))`);
    assert.ok(Buffer.byteLength(text) <= LIMIT && Buffer.byteLength(text) > LIMIT - 130, `${Buffer.byteLength(text)}`);
    const left = Number(text.match(/\n\(Shortened to fit: (\d+) more, of the highest quality, not listed\.\)$/)[1]);
    assert.equal((text.match(/предмет \d+/g) || []).length + left, 100);
    assert.ok(text.includes('Poor: Тяжёлый'));
  }
  say(vm, '#bags what now?');
  assert.equal(sent(vm).length, 1);
  assert.notEqual(vm.get(`${CHAT}.pendingId`), 'nil');
  assert.ok(Buffer.byteLength(outbox(vm)) <= LIMIT);
  clean(vm);
});

test('a list that just fits isn\'t shortened', () => {
  const vm = start({ bags: 'BAGS[0] = { size = 2, { "Aa", 1, 1 }, { "Bb", 1, 1 } }' });
  const whole = Buffer.byteLength(vm.get('(WoWAI.ExpandLinks("#bags "))'));
  for (const [extra, cut] of [[0, false], [1, true]]) {
    const text = vm.get(`(WoWAI.ExpandLinks("#bags " .. ("x"):rep(${LIMIT - whole + extra})))`);
    assert.ok(Buffer.byteLength(text) <= LIMIT);
    assert.equal(!text.endsWith('Common: Aa; Bb'), cut);
  }
});

test('a long message: sent without the list, and said; one too long by itself is WoW AI\'s to refuse', () => {
  const vm = start({ bags: 'for s = 1, 9 do BAGS[0][s] = { "Some item " .. s, 1, 1 } end' });
  say(vm, '#bags ' + 'x'.repeat(2800));
  assert.match(sent(vm)[0], /x\n\n\(My bags aren't attached: the message leaves no room for them\.\)$/);
  assert.match(vm.get('table.concat(STUB.prints, "|")'), /weren't attached/);
  const other = start();
  say(other, '#bags ' + 'x'.repeat(3000));
  assert.deepEqual(sent(other), []);
  assert.match(other.get(`${CHAT}.history[#${CHAT}.history].text`), /too long for one send \(3006 chars/);
});

test('item links in the message keep their tooltips', () => {
  const vm = start({ before: 'STUB.tooltips["item:2140"] = { "Fine Longsword" }' });
  vm.run('OUT, LINKS = WoWAI.ExpandLinks("#bags or |Hitem:2140|h[Fine Longsword]|h?")');
  assert.match(vm.get('OUT'), /^#bags or \[Fine Longsword\]\?\n\n--- Linked from the game ---\n[^]*\n\n--- My bags ---\n16 of 16 slots free/);
  assert.equal(vm.get('LINKS'), '1');
});

test('while a reply is pending: the draft is what was typed', () => {
  const vm = start();
  say(vm, 'hello');
  vm.run('WoWAIInput:SetText("#bags and now?"); WoWAI.SendFromInput()');
  assert.equal(vm.get(`${CHAT}.draft`), '#bags and now?');
  assert.deepEqual(sent(vm), ['hello']);
});

test('while disconnected: the box keeps what was typed; sent once connected, with the bags as they are then', () => {
  const vm = start({ connected: false });
  vm.run('WoWAI.Toggle(true); WoWAIInput:SetText("#bags full?"); WoWAI.SendFromInput()');
  assert.equal(vm.get('WoWAIInput:GetText()'), '#bags full?');
  assert.deepEqual(sent(vm), []);
  vm.run('BAGS[0][1] = { "Apple", 2, 1 }');
  connect(vm);
  assert.deepEqual(sent(vm), ['#bags full?\n\n--- My bags ---\n15 of 16 slots free\nCommon: Apple x2']);
  assert.equal(vm.get('WoWAIInput:GetText()'), '');
  vm.run('WoWAI.Resend()');
  assert.equal(sent(vm).length, 1);
  clean(vm);
});

test('bags that can\'t be read: the message goes out, and says so', () => {
  for (const bags of ['BAGS = {}', 'C_Container = nil', 'C_Container.GetContainerItemInfo = function() error("boom") end']) {
    const vm = start({ bags });
    say(vm, '#bags hm');
    assert.deepEqual(sent(vm), ["#bags hm\n\n(My bags aren't attached: they couldn't be read.)"]);
    assert.equal(vm.get('#ERRORS'), '1');
  }
});

test('a WoW AI without ExpandLinks: said, and nothing touched', () => {
  const vm = start({ connected: false, before: 'WoWAI.ExpandLinks = nil' });
  assert.equal(vm.get('WoWAI.ExpandLinks'), 'nil');
  assert.match(vm.get('table.concat(STUB.prints, "|")'), /#bags doesn't work with this version/);
});
