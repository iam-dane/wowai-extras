-- With the PathLab addon: the way to the stop WoW AI's navigator is on is PathLab's.
--
-- WoW AI says which stops there are and in what order; PathLab finds the way on foot to the
-- current one and draws it on the map and the minimap. All this does is keep PathLab's destination
-- at that stop. Core.lua leaves out the straight line PathLab's replaces, and draws PathLab's route
-- in combat, where OpenMap hides the map it is on.
--
-- Unless "/ai-extras openmap pathlab current" is chosen, it is also asked for the ways between the stops after that one, for
-- Core.lua to draw in place of the straight dotted lines: one search at a time, the nearest first,
-- while the map is open. What it finds is kept until the next reload. That search is on foot only; a
-- leg from one flight master to another is put together here from PathLab's flight lines.
--
-- A destination the player gives PathLab, or clearing ours there, wins: ours is not set again until
-- the player picks a stop or gets a new route.
--
-- While PathLab is in use the agent is told so, with the game details WoW AI sends it: it need not
-- put points on a route that only trace the way. Without PathLab it isn't, and draws them as ever.
--
-- What it relies on:
--   PathlabAPI (version 3): SetGoal, ClearGoal, GetGoal, GetRoute, Subscribe;
--   for the later stops also FindWorldPath, which answers later, and never in combat
--   for flights, which its interface doesn't give: PathlabRides[continent] = { nodes = { [id] = { name, x, y } },
--   flights = { from, to, length, ... }, flightlines = { { from, to, x, y, x, y, ... } } }, in 60ths of a yard, and
--   PathlabSaved.nodes[continent][id], the ones the character knows. Without them a flight is a straight line
--   PathlabOptions.enabled and .world, false when PathLab, or its line on the world map, is switched off
--   WoWAI.GameContext(): the text WoW AI sends the agent
--   WoWAIMapDB.nav = { layer, index }: a new table when the player picks a stop or a route arrives,
--   the same one with another index when the navigator moves on; WoWAIMap.Step(delta, arrived)

local _, ns = ...
local P = {}
ns.PathLab = P

local OWNER = "WoW AI: Extras"
-- (WoW AI keeps its own text to 1400 bytes, and its bridge cuts it at 2000)
local FOR_AGENT = "Map routes: the PathLab addon finds the way on foot between a route's points by itself. "
	.. "Give an ordered route only its real stops, where there is something to do or that the player asked for, "
	.. "even if that is a single point; no points that only trace the way."

local AHEAD = 10         -- how many legs after the current stop are searched
local RETRY_SECONDS = 5  -- when other addons have filled PathLab's queue
local TOLERANCE = 3      -- yards: how far a way drawn with fewer points may be from the one found
local YARD = 60          -- PathLab's own unit, in its data
local AT_MASTER = 100    -- yards: a stop this close to a flight master is at it

local ready = false      -- started, and PathLab is there
local missing            -- why PathLab can't be used, if it's installed but can't
local failed             -- the error it was given up for, if any
local db                 -- WoWAIOpenMapDB: { pathlab = false when switched off, yielded = true while the player's choice wins,
                         --   full = false for no ways to the later stops }
local seenNav            -- the nav table last looked at
local goalId, goalKey    -- our destination in PathLab, and the stop it is for
local paths = {}         -- ways between stops, by Key: { map, points, flight }, or false when there is none
local waiting = {}       -- the coming legs still to be searched, by Key
local answers = 0        -- how many searches have ended
local asking = false     -- one is under way
local changed            -- Core's: the route came, went or moved

-- PathLab's own switches.
local function IsOff(option) return type(PathlabOptions) == "table" and PathlabOptions[option] == false end

local function Active() return ready and not failed and db.pathlab ~= false and not IsOff("enabled") end

-- An error here gives up PathLab, not the map. Reported once.
function P.Safely(fn, ...)
	local ok, result = pcall(fn, ...)
	if ok then return result end
	failed, goalId, goalKey = tostring(result), nil, nil
	print("|cff66ccff[WoW AI: Extras]|r stopped using PathLab after an error; routes are straight lines again. /ai-extras openmap says more.")
	geterrorhandler()(result)
end

-- The stop the navigator is on, or nil.
local function Stop()
	local map = WoWAIMapDB
	local nav = map and map.nav
	if not nav or not map.map then return end
	for _, layer in ipairs(map.map.layers or {}) do
		if layer.name == nav.layer then return layer.points[nav.index], layer end
	end
end

local function Drop()
	local id = goalId
	goalId, goalKey = nil, nil -- first: what PathLab then says of it is no choice of the player's
	if id then PathlabAPI.ClearGoal(id) end
end

local function Guide()
	local nav = WoWAIMapDB and WoWAIMapDB.nav
	if nav ~= seenNav then seenNav, db.yielded = nav, nil end
	local p, layer = Stop()
	if not p then return Drop() end
	if db.yielded then return end
	local key = table.concat({ layer.name, nav.index, p[1], p[2], p[3] }, "|")
	if goalId and key == goalKey then return end
	local title = p[4] and p[4] ~= "" and p[4] or layer.title or layer.name
	-- hold: it stays when PathLab says we're there, until the navigator moves on
	local ok, id = PathlabAPI.SetGoal(p[1], p[2] / 100, p[3] / 100, title, { owner = OWNER, hold = true })
	if ok and id then goalId, goalKey = id, key else Drop() end
end

local function Full() return Active() and db.full ~= false and type(PathlabAPI.FindWorldPath) == "function" end

local function Key(a, b) return table.concat({ a[1], a[2], a[3], b[1], b[2], b[3] }, "|") end

local function WorldPos(p)
	local ok, continent, pos = pcall(C_Map.GetWorldPosFromMapPos, p[1], CreateVector2D(p[2] / 100, p[3] / 100))
	if ok and continent and pos then return continent, pos:GetXY() end
end

-- The points that matter to the line's shape (Douglas-Peucker).
local function Thinned(points)
	local out = { points[1] }
	local function Between(first, last)
		local a, b = points[first], points[last]
		local dx, dy = b.x - a.x, b.y - a.y
		local square, most, at = dx * dx + dy * dy, TOLERANCE ^ 2, nil
		for i = first + 1, last - 1 do
			local p = points[i]
			local t = square > 0 and math.max(0, math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / square)) or 0
			local off = (p.x - a.x - t * dx) ^ 2 + (p.y - a.y - t * dy) ^ 2
			if off > most then most, at = off, i end
		end
		if at then
			Between(first, at)
			Between(at, last)
		else
			out[#out + 1] = b
		end
	end
	if #points > 1 then Between(1, #points) end
	return out
end

-- Corners cut twice (Chaikin): the flight lines have few points.
local function Rounded(points)
	for _ = 1, 2 do
		local out = { points[1] }
		for i = 1, #points - 1 do
			local a, b = points[i], points[i + 1]
			if i > 1 then out[#out + 1] = { x = a.x + (b.x - a.x) / 4, y = a.y + (b.y - a.y) / 4 } end
			if i < #points - 1 then out[#out + 1] = { x = b.x - (b.x - a.x) / 4, y = b.y - (b.y - a.y) / 4 } end
		end
		out[#out + 1] = points[#points]
		points = out
	end
	return points
end

-- The flight master a stop is at, of those the character knows.
local function MasterAt(nodes, known, x, y)
	local best, least = nil, AT_MASTER ^ 2
	for id, node in pairs(nodes) do
		local off = (node[2] / YARD - x) ^ 2 + (node[3] / YARD - y) ^ 2
		if known[id] and off <= least then best, least = id, off end
	end
	return best
end

-- The flight from one stop to another, by the shortest way over flight points the character knows.
local function Flight(a, b)
	local map, ax, ay = WorldPos(a)
	local mapB, bx, by = WorldPos(b)
	local data, known = PathlabRides[map], PathlabSaved.nodes[map]
	if not map or map ~= mapB or not data or not known then return end
	local from, to = MasterAt(data.nodes, known, ax, ay), MasterAt(data.nodes, known, bx, by)
	if not from or not to or from == to then return end

	local length, previous, done = { [from] = 0 }, {}, {}
	while not done[to] do
		local at
		for id, l in pairs(length) do
			if not done[id] and (not at or l < length[at]) then at = id end
		end
		if not at then return end
		done[at] = true
		for i = 1, #data.flights, 3 do
			local next, l = data.flights[i + 1], length[at] + data.flights[i + 2]
			if data.flights[i] == at and known[next] and (not length[next] or l < length[next]) then
				length[next], previous[next] = l, at
			end
		end
	end

	local hops, id = {}, to
	while id ~= from do
		table.insert(hops, 1, { previous[id], id })
		id = previous[id]
	end
	local points = {}
	local function Add(x, y) points[#points + 1] = { x = x / YARD, y = y / YARD } end
	Add(data.nodes[from][2], data.nodes[from][3])
	for _, hop in ipairs(hops) do
		for _, line in ipairs(data.flightlines) do
			if line[1] == hop[1] and line[2] == hop[2] then
				for i = 3, #line - 1, 2 do Add(line[i], line[i + 1]) end
			end
		end
		Add(data.nodes[hop[2]][2], data.nodes[hop[2]][3])
	end
	return { map = map, points = Thinned(Rounded(points)), flight = true }
end

-- The legs after the current stop, nearest first: { from, to, flight = it is flown }.
local function LegsAhead()
	local legs, _, layer = {}, Stop()
	if not layer or not layer.ordered or (WoWAIMapDB.hidden and WoWAIMapDB.hidden[layer.name]) then return legs end
	local count, i = #layer.points, WoWAIMapDB.nav.index
	for _ = 1, math.min(AHEAD, count - 1) do
		local j = i + 1
		if j > count then
			if not layer.loop or count <= 2 then break end
			j = 1
		end
		local a, b = layer.points[i], layer.points[j]
		legs[#legs + 1] = { a, b, flight = a[5] == "flight" and b[5] == "flight" }
		i = j
	end
	return legs
end

local Search

-- Starts the search for one leg. False if it needs none: there can be no way.
local function Ask(key, a, b)
	local map, ax, ay = WorldPos(a)
	local mapB, bx, by = WorldPos(b)
	if not map or map ~= mapB then
		paths[key] = false
		return false
	end
	local ok, why = PathlabAPI.FindWorldPath(map, ax, ay, bx, by, function(path, whyNot)
		asking = false
		P.Safely(function()
			if whyNot ~= "PathLab is off" then
				paths[key] = path and { map = map, points = Thinned(path.points) } or false
				answers = answers + 1
			end
			Search()
		end)
		changed()
	end)
	if ok then
		asking = true
	elseif why == "queue full" then
		asking = true
		C_Timer.After(RETRY_SECONDS, function()
			asking = false
			P.Safely(Search)
		end)
	elseif why ~= "PathLab is off" then
		paths[key] = false
		return false
	end
	return true
end

function Search()
	if not Full() then return end
	local legs = LegsAhead()
	for _, leg in ipairs(legs) do
		local key = Key(leg[1], leg[2])
		if leg.flight and not paths[key] then
			-- (not PathLab's interface, so it may be gone or changed: no reason to give up the rest)
			local ok, path = pcall(Flight, leg[1], leg[2])
			paths[key] = ok and path or nil
		end
	end
	waiting = {}
	for _, leg in ipairs(legs) do
		local key = Key(leg[1], leg[2])
		if not leg.flight and paths[key] == nil and (asking or Ask(key, leg[1], leg[2])) then waiting[key] = true end
	end
end

-- Asks for the next way to a later stop, if one is wanted. Called whenever the map is drawn.
function P.Search() if Full() then P.Safely(Search) end end

-- The way found from one stop to another, { map, points, flight } in yards; nil to draw a
-- straight line.
function P.Path(a, b) return Full() and paths[Key(a, b)] or nil end

-- Whether P.Path has none yet, but may get one.
function P.Waiting(a, b) return Full() and waiting[Key(a, b)] or false end

-- Whether ways to the later stops are wanted at all.
P.Full = Full

-- Changes when P.Path may give something else.
function P.Paths() return Full() and answers or -1 end

-- Whether PathLab finds the ways. The lines it hasn't are dotted then.
P.InUse = Active

-- Puts PathLab's destination at the current stop. Called whenever WoW AI's map changes.
function P.Guide()
	if Active() then
		P.Safely(Guide)
	elseif ready and IsOff("enabled") then
		goalId, goalKey = nil, nil -- set again once PathLab is back on
	end
end

-- Takes our destination out of PathLab.
function P.Drop() if ready and not failed then P.Safely(Drop) end end

-- PathLab's way to the current stop, as its legs; nil when it has none to it, or isn't showing it.
function P.Route()
	if not Active() or not goalId or IsOff("world") then return end
	return P.Safely(function()
		local goal = PathlabAPI.GetGoal() -- (another one while the player runs back to their corpse)
		return goal and goal.id == goalId and PathlabAPI.GetRoute() or nil
	end)
end

local function Heard(event, id)
	if failed or not goalId then return end
	if id == goalId and (event == "replaced" or event == "cleared") then
		goalId, goalKey = nil, nil
		if not IsOff("enabled") then db.yielded = true end -- (PathLab going off is no choice of another place)
	end
	changed()
end

-- Once the game's world is up: PathLab puts back its own last destination then.
function P.Start(onChange)
	if ready or missing or type(PathlabAPI) ~= "table" then return end
	if (tonumber(PathlabAPI.version) or 0) < 3 then missing = "needs a newer version of PathLab" end
	for _, name in ipairs({ "SetGoal", "ClearGoal", "GetGoal", "GetRoute", "Subscribe" }) do
		if type(PathlabAPI[name]) ~= "function" then missing = "this version of PathLab has no " .. name end
	end
	if missing then return end
	WoWAIOpenMapDB = WoWAIOpenMapDB or {}
	db, changed, ready = WoWAIOpenMapDB, onChange, true
	seenNav = WoWAIMapDB and WoWAIMapDB.nav -- as it was left: no new choice
	P.Safely(PathlabAPI.Subscribe, Heard)
	if type(WoWAIMap.Step) == "function" then
		-- Skipping to another stop by hand is a choice too; the navigator moving on isn't.
		hooksecurefunc(WoWAIMap, "Step", function(_, arrived)
			if arrived or not db.yielded then return end
			db.yielded = nil
			P.Guide()
			changed()
		end)
	end
	if type(WoWAI) == "table" and type(WoWAI.GameContext) == "function" then
		local original = WoWAI.GameContext
		function WoWAI.GameContext(...)
			local text = original(...)
			if type(text) == "string" and text ~= "" and Active() then text = text .. "\n" .. FOR_AGENT end
			return text
		end
	end
	P.Guide()
	changed()
end

function P.Switch(on)
	if not ready then return false end
	if not on then P.Drop() end
	db.pathlab, db.yielded = on, nil
	P.Guide()
	changed()
	return true
end

-- Ways to all the coming stops, or only to the current one. False if this PathLab can't.
function P.SwitchFull(on)
	if not ready or on and type(PathlabAPI.FindWorldPath) ~= "function" then return false end
	if on then db.full = nil else db.full = false end
	changed()
	return true
end

-- The later stops, for /ai-extras openmap; nil when PathLab isn't in use.
function P.LaterStatus()
	if not Active() then return end
	if not Full() then return "straight lines. /ai-extras openmap pathlab full shows PathLab's ways there too" end
	local found, none, waiting = 0, 0, 0
	for _, leg in ipairs(LegsAhead()) do
		local path = paths[Key(leg[1], leg[2])]
		if path then found = found + 1 elseif path == false or leg.flight then none = none + 1 else waiting = waiting + 1 end
	end
	return string.format("PathLab's ways: %d found, %d without one, %d to search. /ai-extras openmap pathlab current shows only the current one",
		found, none, waiting)
end

-- For /ai-extras openmap; nil without PathLab.
function P.Status()
	if missing then return "not used: " .. missing end
	if not ready then return end
	if failed then return "not used after an error: " .. failed end
	if db.pathlab == false then return "switched off. /ai-extras openmap pathlab on uses it again" end
	if IsOff("enabled") then return "not used: PathLab is switched off in its own options" end
	if not Stop() then return "on, no stop to go to" end
	if db.yielded then return "on, but leaving PathLab's destination to you. Click a WoW AI stop to use it for the route again" end
	if not goalId then return "on, but it can't find ways to this stop" end
	if P.Route() then return "on, showing the way to the current stop" end
	local goal = PathlabAPI.GetGoal()
	return "on, no way shown yet (PathLab says: " .. tostring(goal and goal.state) .. ")"
end
