// Runs Core.lua next to WoW AI's real Map.lua in a Lua VM. Map.lua is read from the installed
// addon; set WOWAI_DIR to use another copy. OpenMap and the client are stubs (stub.lua).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const luaparse = require('luaparse');
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const WOWAI = process.env.WOWAI_DIR || 'C:/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/WoWAI';
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/^\uFEFF/, '');
const CORE = read(__dirname, '..', 'WoWAI_Extras', 'Core.lua');
const COMMANDS = read(__dirname, '..', 'WoWAI_Extras', 'Commands.lua');
const MAP = read(WOWAI, 'Map.lua');
const PATHLAB_LUA = read(__dirname, '..', 'WoWAI_Extras', 'PathLab.lua');
// PathLab's public interface, as installed. The rest of PathLab is played by pathlab_stub.lua.
const WAY_FILE = path.join(process.env.PATHLAB_DIR || path.join(WOWAI, '..', 'Pathlab'), 'Way.lua');
const WAY = fs.existsSync(WAY_FILE) ? read(WAY_FILE) : null;

const ROUTE = `{ epoch = "e", version = 1, layers = { { name = "walk", title = "Walk", ordered = true, loop = false, points = {
  { 1432, 50, 50, "Thelsamar", "poi" }, { 1426, 50, 50, "Kharanos", "npc" }, { 1432, 20, 20, "Back", "quest" } } } } }`;

// before: Lua run after WoW AI loads and before ours does.
function start({ before = '', map = MAP, open = true, pathlab = false } = {}) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const run = (code, name = 'WoWAI') => {
    if (lauxlib.luaL_loadstring(L, to_luastring(code)) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    lua.lua_pushstring(L, to_luastring(name));
    lua.lua_getglobal(L, to_luastring(name === 'Pathlab' ? 'PATHLAB' : 'NS')); // the addon's private table
    if (lua.lua_pcall(L, 2, 0, 0) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  };
  const get = (expr) => {
    run(`RESULT = tostring(${expr})`);
    lua.lua_getglobal(L, to_luastring('RESULT'));
    const s = to_jsstring(lua.lua_tostring(L, -1));
    lua.lua_pop(L, 1);
    return s;
  };
  run('NS = {}');
  run(read(__dirname, 'stub.lua'));
  run(map);
  run('STUB.Fire("ADDON_LOADED", "WoWAI")');
  if (pathlab) {
    run(read(__dirname, 'pathlab_stub.lua'));
    run(WAY, 'Pathlab');
  }
  if (before) run(before);
  run(PATHLAB_LUA, 'WoWAI_Extras');
  run(CORE, 'WoWAI_Extras');
  run(COMMANDS, 'WoWAI_Extras');
  run('STUB.Fire("PLAYER_LOGIN"); STUB.Fire("PLAYER_ENTERING_WORLD"); STUB.RunTimers()');
  run(`WoWAIMap.Sync(${ROUTE})`);
  if (open) run('WorldMapFrame:Show()');
  return { run, get };
}
const ours = (vm) => vm.get('Pins(2)');
const noErrors = (vm) => assert.equal(vm.get('table.concat(STUB.errors, "|")'), '');

test('Core.lua is valid Lua 5.1, the game\'s version', () => {
  luaparse.parse(CORE, { luaVersion: '5.1' });
  luaparse.parse(PATHLAB_LUA, { luaVersion: '5.1' });
  luaparse.parse(COMMANDS, { luaVersion: '5.1' });
});

test('a route across zones is drawn whole, above OpenMap\'s art, and WoW AI\'s own is hidden', () => {
  const vm = start();
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  assert.equal(vm.get('Lines(2)'), '2');
  assert.equal(vm.get('Overlay(1).shown'), 'false');
  assert.equal(vm.get('Overlay(2).level'), '2085');
  noErrors(vm);
});

test('a loop closes', () => {
  const vm = start();
  vm.run('WoWAIMapDB.map.layers[1].loop = true; WoWAIMap.Refresh()');
  assert.equal(vm.get('Lines(2)'), '3');
});

test('the map underneath changing (WoW AI\'s own hook) moves the pins and leaves its overlay hidden', () => {
  const vm = start();
  vm.run('STUB.map = 1426; WorldMapFrame:OnMapChanged()');
  assert.equal(ours(vm), '1500,350,1 500,350,2 1200,140,3');
  assert.equal(vm.get('Overlay(1).shown'), 'false');
});

test('zooming redraws the pins at the same screen size', () => {
  const vm = start();
  vm.run('STUB.scale = 4; STUB.Frame()');
  assert.equal(vm.get('Overlay(2).children[2].scale'), '0.25');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
});

test('OpenMap switching the map underneath leaves no frame with pins at the last map\'s scale', () => {
  const vm = start();
  // As OpenMap's Switch does, all in one frame: the new map first, then its scale. No OnUpdate runs.
  vm.run('STUB.map = 1426; WorldMapFrame:OnMapChanged(); STUB.scale = 8; WorldMapFrame:OnCanvasScaleChanged()');
  assert.equal(vm.get('Overlay(2).children[2].scale'), '0.125');
  assert.equal(vm.get('Overlay(2).regions[1].thickness'), '0.3125');
  assert.equal(ours(vm), '1500,350,1 500,350,2 1200,140,3');
  noErrors(vm);
});

test('a route arriving while the map is open, hide and show, and a pin click', () => {
  const vm = start();
  vm.run('SlashCmdList.WOWAIMAP("hide walk")');
  assert.equal(ours(vm), '');
  vm.run('SlashCmdList.WOWAIMAP("show walk")');
  assert.notEqual(ours(vm), '');
  vm.run('local b = Overlay(2).children[3]; b.scripts.OnEnter(b); b.scripts.OnClick(b)');
  assert.equal(vm.get('WoWAIMapDB.nav.index'), '2');
  assert.equal(vm.get('Overlay(2).children[3].level - Overlay(2).level'), '20'); // the current stop on top
  vm.run(`local m = ${ROUTE}; m.version = 2; m.layers[1].points[3] = nil; WoWAIMap.Sync(m)`);
  assert.equal(ours(vm), '500,350,1 -500,350,2');
  noErrors(vm);
});

test('on Blizzard\'s map WoW AI draws by itself, and ours comes back with OpenMap\'s', () => {
  const vm = start();
  vm.run('OM.stitched = false; OM.cb.OpenMap_StitchedChanged("OpenMap_StitchedChanged", false)');
  assert.equal(ours(vm), '');
  assert.equal(vm.get('Pins(1)'), '500,350,1 200,140,3');
  vm.run('OM.stitched = true; OM.cb.OpenMap_StitchedChanged("OpenMap_StitchedChanged", true)');
  assert.equal(vm.get('Pins(1)'), '');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
});

test('opened in combat: no frame level is touched until it ends', () => {
  const vm = start({ open: false });
  vm.run('STUB.combat = true');
  // (WoW AI 0.6.0 sets its own pins\' levels in combat; only ours are judged here)
  vm.run('local m = getmetatable(WorldMapFrame).__index; local set = m.SetFrameLevel; m.SetFrameLevel = function(self, l) if STUB.combat and self.parent == Overlay(1) then return end return set(self, l) end');
  vm.run('WorldMapFrame:Show()');
  noErrors(vm);
  assert.notEqual(vm.get('Overlay(2).level'), '2085');
  vm.run('STUB.combat = false; STUB.Fire("PLAYER_REGEN_ENABLED"); STUB.RunTimers()');
  assert.equal(vm.get('Overlay(2).level'), '2085');
  noErrors(vm);
});

test('takes over from a WoW AI that draws above OpenMap\'s art itself (0.6.1 on), in and out of combat', () => {
  const raising = MAP.replace('function M.Refresh()', 'function M.Refresh()\n\tif overlay and OpenMapAPI and not InCombatLockdown() then overlay:SetFrameLevel(OpenMapAPI.ArtTopLevel() + 2) end');
  assert.notEqual(raising, MAP);
  const vm = start({ map: raising });
  assert.equal(vm.get('Overlay(1).level'), '2085'); // it did raise itself
  const mine = (when) => {
    assert.equal(vm.get('Overlay(1).shown'), 'false', when);
    assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3', when);
  };
  mine('opened');
  vm.run('WorldMapFrame:OnMapChanged()');
  mine('its own hook drew again');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(vm.get('STUB.prints[#STUB.prints - 2]'), /OpenMap: on\. Its map in use: yes/);
  vm.run(FIGHT);
  assert.equal(vm.get('Pins(3)'), '600,160,1 -1400,160,2 0,-260,3');
  vm.run('STUB.Fight(false)');
  mine('after the fight');
  noErrors(vm);
});

test('a changed WoW AI or OpenMap: said, and nothing replaced', () => {
  for (const before of ['OpenMapAPI.major = 2', 'OpenMapAPI.WorldFromMap = nil', 'WoWAIMap.Navigate = nil']) {
    const vm = start({ before: `${before}; WAS = WoWAIMap.Refresh`, open: false });
    assert.equal(vm.get('WoWAIMap.Refresh == WAS'), 'true');
    assert.match(vm.get('table.concat(STUB.prints, "|")'), /not active/);
  }
});

test('without OpenMap WoW AI draws its routes itself, PathLab is left alone, and nothing is said', () => {
  for (const pathlab of [false, true]) {
    if (pathlab && !WAY) continue;
    const vm = start({ before: 'OpenMapAPI = nil; WAS = WoWAIMap.Refresh; WoWAI = WoWAI or {}; CONTEXT = function() return "x" end; WoWAI.GameContext = CONTEXT; '
      + 'if PathlabAPI then local set = PathlabAPI.SetGoal; PathlabAPI.SetGoal = function(...) GOAL_SET = true; return set(...) end end', pathlab });
    assert.equal(vm.get('WoWAIMap.Refresh == WAS'), 'true');
    assert.notEqual(vm.get('Pins(1)'), ''); // WoW AI's own overlay
    assert.equal(vm.get('Overlay(2)'), 'nil');
    assert.equal(vm.get('WoWAI.GameContext == CONTEXT'), 'true');
    assert.equal(vm.get('GOAL_SET'), 'nil');
    assert.doesNotMatch(vm.get('table.concat(STUB.prints, "|")'), /Extras/);
    vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
    assert.match(vm.get('STUB.prints[#STUB.prints]'), /off: OpenMap isn't installed or enabled/);
    noErrors(vm);
  }
});

test('an error while drawing is reported once and gives the map back to WoW AI', () => {
  const vm = start({ before: 'WAS = WoWAIMap.Refresh', open: false });
  vm.run('OpenMapAPI.WorldFromMap = function() error("boom") end; WorldMapFrame:Show(); WorldMapFrame:OnMapChanged()');
  assert.equal(vm.get('#STUB.errors'), '1');
  assert.equal(vm.get('WoWAIMap.Refresh == WAS'), 'true');
  assert.equal(vm.get('Overlay(1).shown'), 'true');
});

test('/ai-extras openmap says how things are, on and off', () => {
  const vm = start();
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(vm.get('STUB.prints[#STUB.prints - 1]'), /3 pin\(s\), 2 line\(s\)\. Levels: art 2083, ours 2085, WoW AI's (2000|2085)/);
  assert.match(vm.get('STUB.prints[#STUB.prints]'), /in combat: 0 pin/);
});

// The map at scale 2, scrolled to (.4, .6) of Loch Modan: OpenMap's GetView says .24, .36 at zoom 25.
const FIGHT = 'STUB.scale = 2; STUB.Frame(); STUB.Fight(true)';

test('/ai-extras lists the commands, also after one it does not know; /aiopenmap is gone', () => {
  const vm = start();
  assert.equal(vm.get('SLASH_WOWAIEXTRAS1'), '/ai-extras');
  assert.equal(vm.get('SlashCmdList.WOWAIOPENMAP'), 'nil');
  const say = (msg) => {
    vm.run(`STUB.prints = {}; SlashCmdList.WOWAIEXTRAS("${msg}")`);
    return vm.get('table.concat(STUB.prints, "|")');
  };
  for (const msg of ['', '  ']) assert.match(say(msg), /^[^|]*\|[^|]*\|r commands:/);
  for (const [msg, what] of [['Nope', 'nope'], ['openmap pathlab', 'openmap pathlab'], ['openmap pathlab maybe', 'openmap pathlab maybe']]) {
    const out = say(msg);
    assert.ok(out.includes(`there is no "${what}".`) && out.includes('commands:'), out);
  }
  const status = say(' OpenMap ');
  assert.ok(status.includes('OpenMap: on.') && !status.includes('commands:'), status);
  noErrors(vm);
});

test('in combat the route moves to a layer over OpenMap\'s own view, at the same place on screen', () => {
  const vm = start();
  vm.run(FIGHT);
  // On the canvas pin 1 is at 500,350: from the view's middle (400,300 px) that's (500 - 400) * 2, (350 - 420) * 2.
  assert.equal(vm.get('Pins(3)'), '600,160,1 -1400,160,2 0,-260,3');
  assert.equal(vm.get('Lines(3)'), '2');
  assert.equal(ours(vm), '');
  assert.equal(vm.get('Overlay(3).parent.strata .. Overlay(3).parent.level'), 'HIGH9400');
  assert.equal(vm.get('Overlay(3).children[2].level'), '9421'); // the stop navigated to
  assert.equal(vm.get('Overlay(3).children[3].level'), '9411');
  noErrors(vm);
});

test('in combat it follows a drag, a zoom, a pin click and a resize', () => {
  const vm = start();
  vm.run(FIGHT);
  vm.run('OM.u = 0.25; OM.v = 0.35; STUB.Frame()');
  assert.equal(vm.get('Pins(3)'), '400,300,1 -1600,300,2 -200,-120,3');
  vm.run('OM.zoom = 50; STUB.Frame()');
  assert.equal(vm.get('Pins(3)'), '400,300,1 -3600,300,2 -800,-540,3');
  assert.equal(vm.get('Overlay(3).children[2].scale'), '1.0'); // the same size at any zoom
  vm.run('WorldMapFrame.ScrollContainer:SetSize(1000, 600); STUB.Frame()');
  assert.match(vm.get('Pins(3)'), /^500,300,1 /);
  vm.run('local b = Overlay(3).children[3]; b.scripts.OnClick(b)');
  assert.equal(vm.get('WoWAIMapDB.nav.index'), '2');
  assert.equal(vm.get('Overlay(3).children[3].level'), '9421');
  noErrors(vm);
});

test('the fight over, the route is back on the map; closing the map in one is fine too', () => {
  const vm = start();
  vm.run(FIGHT + '; STUB.Fight(false)');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  assert.equal(vm.get('Pins(3)'), '');
  vm.run('STUB.Fight(true); WorldMapFrame:Hide(); STUB.Fight(false); WorldMapFrame:Show(); STUB.Frame()');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  assert.equal(vm.get('Overlay(2).level'), '2085');
  noErrors(vm);
});

test('combat without OpenMap\'s own view, and the controller view, leave the map\'s layer in use', () => {
  const vm = start();
  vm.run('STUB.combat = true; STUB.Frame()');
  assert.notEqual(ours(vm), '');
  vm.run('STUB.combat = false; OM.showing = "pad"; WorldMapFrame:GetCanvas():SetAlpha(0); STUB.Frame()');
  assert.equal(vm.get('Pins(3)'), '');
  noErrors(vm);
});

test('an error in combat gives up only the combat layer', () => {
  const vm = start();
  vm.run('OpenMapAPI.GetView = function() error("boom") end; ' + FIGHT + '; STUB.Frame(); STUB.Frame()');
  assert.equal(vm.get('#STUB.errors'), '1');
  vm.run('STUB.Fight(false)');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(vm.get('STUB.prints[#STUB.prints]'), /in combat: .*boom/);
});


// With PathLab.
const withPathLab = (name, fn) => test(`PathLab: ${name}`, { skip: WAY ? false : 'PathLab is not installed (set PATHLAB_DIR)' }, fn);
const goal = (vm) => vm.get('PATHLAB.Goal()');
const lastLine = (vm) => vm.get('STUB.prints[#STUB.prints]');

withPathLab('gets the stop the navigator is on, and the next as it moves on', () => {
  const vm = start({ pathlab: true });
  assert.equal(goal(vm), 'Thelsamar@-500,-500 held');
  vm.run('WoWAIMap.Step(1, true); PATHLAB.Tick()');
  assert.equal(goal(vm), 'Kharanos@-500,500 held');
  vm.run('WoWAIMap.Navigate("walk", 3); PATHLAB.Tick()');
  assert.equal(goal(vm), 'Back@-200,-200 held');
  vm.run('WoWAIMap.Step(1, true); PATHLAB.Tick()'); // past the last one: the route is finished
  assert.equal(goal(vm), 'none');
  noErrors(vm);
});

withPathLab('is guided with the map closed, and when the route goes away', () => {
  const vm = start({ pathlab: true, open: false });
  assert.equal(goal(vm), 'Thelsamar@-500,-500 held');
  vm.run('WoWAIMap.Sync({ epoch = "e", version = 2, layers = {} })');
  assert.equal(goal(vm), 'none');
  noErrors(vm);
});

withPathLab('its way takes the place of the straight line to the current stop, once found', () => {
  const vm = start({ pathlab: true });
  vm.run('WoWAIMap.Navigate("walk", 2); PATHLAB.Tick()');
  // WoW AI's lines are dotted, a dot every 10 px: 1000 px to stop 2, and from there 731 to stop 3.
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '0,173');
  vm.run('PATHLAB.Found()');
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '0,73');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  vm.run('PathlabOptions = { world = false }; WoWAIMap.Refresh()'); // PathLab doesn't show it on the map
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '0,173');
  vm.run('STUB.scale = 20; STUB.Frame()'); // 34600 px of them: no more than 1500, further apart
  assert.equal(vm.get('Dots(2) > 1490 and Dots(2) <= 1500'), 'true');
  vm.run('SlashCmdList.WOWAIMAP("hide walk")');
  assert.equal(vm.get('Dots(2)'), '0');
  noErrors(vm);
});

withPathLab('in combat its way is drawn on our layer, and follows the player without touching the pins', () => {
  const vm = start({ pathlab: true });
  vm.run('PATHLAB.Found(); ' + FIGHT);
  assert.equal(vm.get('Lines(3)'), '5'); // the way; the route's own two are dotted
  assert.equal(vm.get('Dots(3) > 0'), 'true');
  assert.equal(vm.get('Pins(3)'), '600,160,1 -1400,160,2 0,-260,3');
  // It ends at pin 1, the stop.
  assert.equal(vm.get('string.format("%.0f,%.0f", Overlay(3).regions[5].to[1], -Overlay(3).regions[5].to[2])'), '600,160');
  vm.run('HID = 0; local b = Overlay(3).children[2]; b.Hide = function(s) HID = HID + 1; s.shown = false end');
  vm.run('PATHLAB.Pathlab.line.at = 3; STUB.time = STUB.time + 1; STUB.Frame()');
  assert.equal(vm.get('Lines(3)'), '3'); // the way now goes from the player to its last 3 points
  assert.equal(vm.get('HID'), '0');
  vm.run('STUB.Fight(false)');
  assert.equal(vm.get('Lines(2)'), '0'); // PathLab's own line is on the map again
  noErrors(vm);
});

withPathLab('a destination of the player\'s is left alone until they pick a stop again', () => {
  for (const [how, left] of [['PATHLAB.Pathlab.set(0, 1, 2, nil, nil, { title = "Mine" })', 'Mine@1,2'], ['PATHLAB.Pathlab.clear_route()', 'none']]) {
    for (const [pick, title] of [['WoWAIMap.Navigate("walk", 3)', 'Back'], ['SlashCmdList.WOWAIMAP("next")', 'Back']]) {
      const vm = start({ pathlab: true });
      vm.run(`${how}; PATHLAB.Tick(); WoWAIMap.Refresh()`);
      assert.equal(goal(vm), left);
      vm.run('WoWAIMap.Step(1, true); PATHLAB.Tick()'); // the navigator moving on is no choice
      assert.equal(goal(vm), left);
      vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
      assert.match(lastLine(vm), /leaving PathLab's destination to you/);
      assert.equal(vm.get('WoWAIOpenMapDB.yielded'), 'true'); // kept over a reload
      vm.run(`${pick}; PATHLAB.Tick()`);
      assert.match(goal(vm), new RegExp(`^${title}@`));
      noErrors(vm);
    }
  }
});

withPathLab('left alone over a reload too; a new route is a choice', () => {
  const vm = start({
    pathlab: true,
    before: 'WoWAIOpenMapDB = { yielded = true }; WoWAIMapDB.nav = { layer = "walk", index = 1 }; WoWAIMapDB.map = { epoch = "e", version = 1, layers = { { name = "walk", ordered = true, points = { { 1432, 50, 50, "Thelsamar", "poi" } } } } }',
  });
  assert.equal(goal(vm), 'none');
  vm.run(`local m = ${ROUTE}; m.version = 2; WoWAIMap.Sync(m)`);
  assert.equal(goal(vm), 'Thelsamar@-500,-500 held');
  noErrors(vm);
});

withPathLab('can be switched off and on', () => {
  const vm = start({ pathlab: true });
  vm.run('WoWAIMap.Navigate("walk", 2); PATHLAB.Found(); SlashCmdList.WOWAIEXTRAS("openmap pathlab off"); PATHLAB.Tick()');
  assert.equal(goal(vm), 'none');
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '2,0'); // solid again
  assert.match(lastLine(vm), /switched off/);
  vm.run('WoWAIMap.Navigate("walk", 1)');
  assert.equal(goal(vm), 'none');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap pathlab on")');
  assert.equal(goal(vm), 'Thelsamar@-500,-500 held');
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '0,173');
  noErrors(vm);
});

withPathLab('refusing a stop, missing functions and errors leave the straight lines', () => {
  let vm = start({ pathlab: true, before: 'PATHLAB.refuses = true' });
  assert.equal(vm.get('Dots(2)'), '173');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(lastLine(vm), /can't find ways to this stop/);
  noErrors(vm);

  vm = start({ pathlab: true, before: 'PathlabAPI.GetRoute = nil' });
  assert.equal(vm.get('Lines(2)'), '2');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(lastLine(vm), /no GetRoute/);
  noErrors(vm);

  vm = start({ pathlab: true, before: 'PathlabAPI.SetGoal = function() error("boom") end' });
  vm.run('WoWAIMap.Refresh(); WoWAIMap.Refresh()');
  assert.equal(vm.get('#STUB.errors'), '1');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  assert.equal(vm.get('Lines(2)'), '2');

  vm = start({ pathlab: true });
  vm.run('OpenMapAPI.CanvasFromWorldPos = function() error("boom") end; PATHLAB.Found(); ' + FIGHT + '; STUB.time = STUB.time + 1; STUB.Frame()');
  assert.equal(vm.get('#STUB.errors'), '1');
  assert.equal(vm.get('Pins(3)'), '600,160,1 -1400,160,2 0,-260,3'); // the combat layer stays
  assert.equal(vm.get('Lines(3)'), '2');
});

const CONTEXT = 'WoWAI = { GameContext = function() return CTX or "Game: Forever" end }';

withPathLab('the agent is told to give only real stops, but only while PathLab is in use', () => {
  const vm = start({ pathlab: true, before: CONTEXT });
  assert.match(vm.get('WoWAI.GameContext()'), /^Game: Forever\nMap routes: the PathLab addon .* only trace the way\.$/);
  assert.equal(vm.get('#WoWAI.GameContext() < 600'), 'true'); // 1400 of WoW AI's own and this must stay under 2000
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap pathlab off")');
  assert.equal(vm.get('WoWAI.GameContext()'), 'Game: Forever');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap pathlab on"); PathlabOptions = { enabled = false }');
  assert.equal(vm.get('WoWAI.GameContext()'), 'Game: Forever');
  vm.run('PathlabOptions.enabled = true; CTX = ""'); // WoW AI's context setting off: nothing is sent
  assert.equal(vm.get('WoWAI.GameContext()'), '');
});

withPathLab('switched off in its own options it is as if not installed, and is guided again once on', () => {
  for (const clears of ['PATHLAB.Pathlab.clear_route(); PATHLAB.Tick(); ', '']) {
    const vm = start({ pathlab: true });
    vm.run(`PathlabOptions = { enabled = false }; ${clears}WoWAIMap.Refresh()`);
    assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '2,0');
    vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
    assert.match(lastLine(vm), /switched off in its own options/);
    vm.run('PathlabOptions.enabled = true; WoWAIMap.Refresh()');
    assert.equal(goal(vm), 'Thelsamar@-500,-500 held');
    assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '0,173');
    noErrors(vm);
  }
});

const FULL = 'SlashCmdList.WOWAIEXTRAS("openmap pathlab full")';
const CURRENT = 'SlashCmdList.WOWAIEXTRAS("openmap pathlab current")';
// Does a shown line on the map start or end within 3 px of x, y? Or, with a color, one of that color?
const cornerAt = (vm, x, y) => {
  vm.run(`FOUND = false; for _, r in ipairs(Overlay(2).regions) do if r.kind == "Line" and r.shown then
    for _, e in ipairs({ r.from, r.to }) do if math.abs(e[1] - ${x}) < 3 and math.abs(-e[2] - ${y}) < 3 then FOUND = true end end end end`);
  return vm.get('FOUND') === 'true';
};

withPathLab('later stops: its ways one by one unless "current" is chosen, then straight dots', () => {
  const vm = start({ pathlab: true });
  assert.equal(vm.get('Dots(2)'), '173');
  assert.equal(vm.get('PATHLAB.Asked()'), '-500,-500>-500,500'); // one at a time, the nearest first
  vm.run('HID = 0; for _, b in ipairs(Overlay(2).children) do b.Hide = function(s) HID = HID + 1; s.shown = false end end');
  vm.run('PATHLAB.Answer()');
  assert.equal(vm.get('PATHLAB.Asked()'), '-500,500>-200,-200');
  vm.run('PATHLAB.Answer()');
  assert.equal(vm.get('PATHLAB.Asked()'), '');
  // Stop 2 (-500,350) to 3 (200,140) by the corner -500,140, and no dots left.
  assert.equal(cornerAt(vm, -500, 140), true);
  assert.equal(vm.get('Dots(2)'), '0');
  assert.equal(vm.get('HID'), '0'); // no pin lost a click or a tooltip to it
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(vm.get('STUB.prints[#STUB.prints - 1]'), /Later stops: .*2 found, 0 without one, 0 to search/);
  vm.run(CURRENT);
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '0,173');
  assert.equal(vm.get('tostring(WoWAIOpenMapDB.full)'), 'false');
  vm.run(FULL); // remembered: not searched again
  assert.equal(vm.get('#PATHLAB.asked .. "," .. Dots(2)'), '0,0');
  noErrors(vm);
});

withPathLab('later stops: grey dots pulse slightly while a leg is still to be searched, and no longer', () => {
  const vm = start({ pathlab: true });
  const grey = `GREYS = 0; for _, f in ipairs({ Overlay(2), Overlay(2).children[1] }) do for _, r in ipairs(f.regions) do
    if r.kind == "Texture" and r.shown and r.color[1] == r.color[3] then GREYS = GREYS + 1 end end end`;
  vm.run(grey);
  assert.equal(vm.get('Dots(2, "waiting") .. "," .. GREYS'), '173,173'); // the second one too, not asked for yet
  vm.run(`HID, LEAST, MOST = 0, 1, 0; for _, b in ipairs(Overlay(2).children) do b.Hide = function(s) HID = HID + 1; s.shown = false end end
    for i = 1, 60 do STUB.time = STUB.time + 0.1; STUB.Frame(); local a = Overlay(2).children[1]:GetAlpha(); LEAST, MOST = math.min(LEAST, a), math.max(MOST, a) end`);
  assert.equal(vm.get('LEAST >= 0.6 and LEAST < 0.62 and MOST <= 0.8 and MOST > 0.78'), 'true');
  assert.equal(vm.get('Overlay(2):GetAlpha() .. "," .. HID'), '1,0'); // nothing else pulses
  vm.run('PATHLAB.Answer("no way")');
  assert.equal(vm.get('Dots(2) .. "," .. Dots(2, "waiting")'), '173,73');
  vm.run('PATHLAB.Answer("no way")');
  vm.run(grey);
  assert.equal(vm.get('Dots(2, "waiting") .. "," .. GREYS'), '0,173');
  vm.run(`${CURRENT}; ${grey}`); // the stops' colors, as ever
  assert.equal(vm.get('Dots(2) .. "," .. Dots(2, "waiting")'), '173,0');
  assert.equal(vm.get('GREYS < 173'), 'true');
  noErrors(vm);
});

withPathLab('later stops: the ways found are drawn in combat too', () => {
  const vm = start({ pathlab: true });
  vm.run(`${FULL}; PATHLAB.Answer(); ${FIGHT}`);
  assert.equal(vm.get('Lines(3) > 0 and Dots(3) > 0'), 'true');
  vm.run('PATHLAB.Answer()');
  assert.equal(vm.get('Lines(3) > 0 and Dots(3) == 0'), 'true');
  noErrors(vm);
});

withPathLab('later stops: no way, a full queue and PathLab going off', () => {
  let vm = start({ pathlab: true });
  vm.run(`${FULL}; PATHLAB.Answer("no way"); PATHLAB.Answer("no way"); WoWAIMap.Refresh()`);
  assert.equal(vm.get('#PATHLAB.asked .. "," .. Dots(2)'), '0,173');

  vm = start({ pathlab: true, before: 'PATHLAB.full = true' });
  vm.run('WoWAIMap.Refresh(); PATHLAB.full = false');
  assert.equal(vm.get('#STUB.timers'), '1');
  vm.run('STUB.RunTimers()');
  assert.equal(vm.get('#PATHLAB.asked'), '1');

  vm.run('PathlabOptions = { enabled = false }; PATHLAB.Answer("PathLab is off")');
  assert.equal(vm.get('#PATHLAB.asked .. "," .. Lines(2) .. "," .. Dots(2)'), '0,2,0');
  vm.run('PathlabOptions.enabled = true; WoWAIMap.Refresh()');
  assert.equal(vm.get('PATHLAB.Asked()'), '-500,-500>-500,500'); // that was no answer: asked again
  noErrors(vm);
});

withPathLab('later stops: not between flight points or to other continents, only the next 10, and round a loop', () => {
  const points = (n, kind) => Array.from({ length: n }, (_, i) => `{ 1432, ${i + 1}, 50, "p", "${kind}" }`).join(',');
  const sync = (pts, loop) => `WoWAIMap.Sync({ epoch = "e", version = 9, layers = { { name = "r", ordered = true, loop = ${loop}, points = { ${pts} } } } })`;
  const count = 'COUNT = 0; while PATHLAB.asked[1] do COUNT = COUNT + 1; PATHLAB.Answer() end';
  for (const [pts, loop, searches] of [
    [points(3, 'flight'), false, 0], [points(30, 'quest'), false, 10], [points(3, 'quest'), false, 2],
    [points(1, 'quest'), false, 0], [points(4, 'quest'), true, 3],
  ]) {
    const vm = start({ pathlab: true, before: 'WoWAIOpenMapDB = {}', open: false });
    vm.run(`${sync(pts, loop)}; WorldMapFrame:Show(); ${count}`);
    assert.equal(vm.get('COUNT'), String(searches));
    noErrors(vm);
  }
  const vm = start({ pathlab: true, before: 'local was = C_Map.GetWorldPosFromMapPos; C_Map.GetWorldPosFromMapPos = function(m, p) local _, v = was(m, p); return m, v end' });
  vm.run(FULL);
  assert.equal(vm.get('#PATHLAB.asked .. "," .. Dots(2)'), '0,173');
  // Looping, from the last stop: back to the first and on.
  const loop = start({ pathlab: true, before: 'WoWAIOpenMapDB = { full = false }' });
  loop.run(`${sync(points(4, 'quest'), true)}; WoWAIMap.Navigate("r", 4); ${FULL}`);
  assert.equal(loop.get('PATHLAB.Asked()'), '-500,-40>-500,-10');
});

// Flight points at stops 1 to 3 (1432 at 10,10; 90,10; 90,90), and one between 1 and 2 at 50,50.
const FLIGHTS = `
  PathlabRides = { [0] = {
    nodes = { [1] = { "A", -6000, -6000 }, [2] = { "B", -6000, -54000 }, [3] = { "C", -54000, -54000 }, [4] = { "D", -30000, -30000 } },
    flights = { 1, 4, 10, 4, 2, 10, 1, 2, 50, 2, 3, 10 },
    flightlines = { { 1, 4, -18000, -6000 }, { 4, 2, -42000, -42000 }, { 2, 3, -30000, -48000 } },
  } }
  PathlabSaved = { nodes = { [0] = { [1] = true, [2] = true, [3] = true, [4] = true } } }
  `;
const STRAIGHT = '(Dots(2) >= 134 and Dots(2) <= 136)'; // 800 + 560 px, a dot every 10
const FLY = `WoWAIMap.Sync({ epoch = "e", version = 9, layers = { { name = "r", ordered = true, points = {
  { 1432, 10, 10, "A", "flight" }, { 1432, 90, 10, "B", "flight" }, { 1432, 90, 90, "C", "flight" } } } } }); WorldMapFrame:Show()`;

withPathLab('later stops: a flight follows PathLab\'s flight lines, over the points the character knows', () => {
  const fly = (before = '') => {
    const vm = start({ pathlab: true, before: `${FLIGHTS}; ${before}`, open: false });
    vm.run(FLY);
    assert.equal(vm.get('#PATHLAB.asked'), '0'); // nothing to walk
    noErrors(vm);
    return vm;
  };
  let vm = fly();
  assert.equal(vm.get('Lines(2) == 0 and Dots(2) == 0 and Dashes(2) > 0'), 'true');
  // 1 to 2 goes by 4, whose lines swing down to y = 490 (rounded off); straight it would stay at 70.
  vm.run('LOW = 0; for _, r in ipairs(Overlay(2).regions) do if r.kind == "Line" and r.shown and r.to[1] < 750 then LOW = math.max(LOW, -r.to[2]) end end');
  assert.equal(vm.get('LOW > 380'), 'true');
  assert.equal(vm.get('Dashes(2) > 80'), 'true'); // straight, 1360 px would take 80
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(vm.get('STUB.prints[#STUB.prints - 1]'), /2 found, 0 without one, 0 to search/);

  vm = fly('PathlabSaved.nodes[0][4] = nil'); // 4 not learned: straight there, for which there is no line
  vm.run('LOW = 0; for _, r in ipairs(Overlay(2).regions) do if r.kind == "Line" and r.shown and r.to[1] < 750 then LOW = math.max(LOW, -r.to[2]) end end');
  assert.equal(vm.get('LOW < 380'), 'true');

  for (const gone of ['PathlabSaved.nodes[0][2] = nil', 'PathlabSaved = nil', 'PathlabRides = nil', 'PathlabRides[0].nodes = { "changed" }']) {
    vm = fly(gone);
    assert.equal(vm.get(`Lines(2) + Dashes(2) == 0 and ${STRAIGHT} and Dots(2, "waiting") == 0`), 'true', gone); // there is nothing to wait for
    vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
    assert.match(vm.get('STUB.prints[#STUB.prints - 1]'), /0 found, 2 without one, 0 to search/);
  }
  vm = fly();
  vm.run(CURRENT);
  assert.equal(vm.get(STRAIGHT), 'true');
  assert.equal(vm.get('Dashes(2)'), '0');
  vm = fly('WoWAIOpenMapDB = { full = false }'); // the choice is kept over a reload
  assert.equal(vm.get(STRAIGHT), 'true');
});

withPathLab('later stops: an error or a PathLab without the search leaves the rest working', () => {
  let vm = start({ pathlab: true, before: 'PathlabAPI.FindWorldPath = nil' });
  vm.run(FULL);
  assert.match(lastLine(vm), /can't be used for that/);
  assert.equal(vm.get('Dots(2)'), '173');
  noErrors(vm);
  vm = start({ pathlab: true, before: 'PathlabAPI.FindWorldPath = function() error("boom") end' });
  vm.run(`${FULL}; WoWAIMap.Refresh(); WoWAIMap.Refresh()`);
  assert.equal(vm.get('#STUB.errors'), '1');
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '2,0');
  assert.equal(ours(vm), '500,350,1 -500,350,2 200,140,3');
});

test('without PathLab nothing changes: solid lines, and the agent told nothing of it', () => {
  const vm = start({ before: `${CONTEXT}; WAS = WoWAI.GameContext` });
  assert.equal(vm.get('Lines(2) .. "," .. Dots(2)'), '2,0');
  assert.equal(vm.get('WoWAI.GameContext == WAS'), 'true');
  vm.run('SlashCmdList.WOWAIEXTRAS("openmap")');
  assert.match(lastLine(vm), /^.*in combat:/);
  assert.equal(vm.get('tostring(WoWAIOpenMapDB)'), 'nil');
  noErrors(vm);
});
