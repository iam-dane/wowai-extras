// Runs this addon's files next to WoW AI's real WoWAI.lua, read from the installed addon (WOWAI_DIR
// for another copy), so that sending, drafts and waiting for the bridge are the real thing. The game
// is played by WoW AI's own test stub (wowai_stub.lua).
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const WOWAI = process.env.WOWAI_DIR || 'C:/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/WoWAI';
const ADDON = path.join(__dirname, '..', 'WoWAI_Extras');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/^\uFEFF/, '');
const LIMIT = 2900; // Codec.MAX_PAYLOAD - 300

// files: this addon's files to run after WoW AI's; stub: the game's side of them; setup: run once logged in.
function start({ files, stub, connected = true, setup = '', before = '' }) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const run = (code, name = 'WoWAI') => { // each add-on's files get its name and a table of their own
    if (lauxlib.luaL_loadstring(L, to_luastring(code)) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    lua.lua_pushstring(L, to_luastring(name));
    lua.lua_getglobal(L, to_luastring(`NS_${name}`));
    if (lua.lua_pcall(L, 2, 0, 0) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  };
  const get = (expr) => {
    run(`RESULT = tostring(${expr})`);
    lua.lua_getglobal(L, to_luastring('RESULT'));
    const s = to_jsstring(lua.lua_tostring(L, -1));
    lua.lua_pop(L, 1);
    return s;
  };
  run(read(__dirname, 'wowai_stub.lua'));
  run('ERRORS = {}; function geterrorhandler() return function(e) table.insert(ERRORS, tostring(e)) end end');
  run(stub);
  for (const f of ['Codec.lua', 'Inbox.lua', 'Skin.lua', 'WoWAI.lua']) run(read(WOWAI, f));
  run('WoWAI_Inbox = nil'); // the installed one has the player's last replies
  run('NS_WoWAI_Extras = {}');
  if (before) run(before);
  for (const f of files) run(read(ADDON, f), 'WoWAI_Extras');
  run('STUB.FireEvent("ADDON_LOADED", "WoWAI"); STUB.FireEvent("PLAYER_LOGIN")');
  run(setup);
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

module.exports = { WOWAI, ADDON, LIMIT, read, start, connect, CHAT, sent, outbox, say, clean };
