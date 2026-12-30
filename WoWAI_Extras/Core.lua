-- WoW AI: Extras. Draws WoW AI's map layers (routes, pins) on OpenMap's stitched world map.
--
-- This addon replaces WoWAIMap.Refresh (in memory; no file of either addon is touched) and
-- draws WoW AI's layers on an overlay of its own, above the art, wherever they are on the
-- stitched world. While OpenMap isn't showing its stitched map, WoW AI's own drawing is used,
-- untouched.
--
-- WoW AI 0.6.0 draws under OpenMap's art, and only the zone the map is on. From 0.6.1 it draws
-- above the art and across zones by itself, but not on OpenMap's combat view, and it follows a
-- zoom up to a tenth of a second late. So this one takes over there too, and hides WoW AI's.
--
-- There are two surfaces to draw on, one in use at a time:
--   onMap   a child of the map's canvas, which carries it along as it pans and zooms.
--   onView  in combat OpenMap makes that canvas see-through and shows its art on a view of its
--           own above it. This one lies over that, and is laid out here from OpenMapAPI.GetView().
--
-- What it relies on:
--   WoWAIMap.Refresh / .Navigate, WoWAIMapDB = { map = { layers }, hidden, nav }
--   OpenMapAPI (major 1): IsStitched, ArtTopLevel, WorldFromMap, MapFromWorld, RegisterCallback;
--   for combat also GetView, and that the canvas's alpha is 0 while OpenMap's own view is up;
--   for PathLab's ways (in combat, and between later stops) also CanvasFromWorldPos
--
-- PathLab.lua has the PathLab addon, if there, find the way to the current stop, and unless
-- the player doesn't want it to the ones after.

local _, ns = ...
local PathLab = ns.PathLab

local PIN_SIZE, LINE_WIDTH = 16, 2.5 -- on-screen size, as WoW AI's
local ABOVE_ART = 2                  -- our overlay, this many levels over OpenMap's art
local PIN_LEVEL, CURRENT_LEVEL = 10, 20 -- pins over the overlay; the navigator's stop on top
local VIEW_STRATA, VIEW_LEVEL = "HIGH", 9400 -- onView: OpenMap's icons are in this strata too, from about 9300
local DOT_SIZE, DOT_GAP = 4, 10      -- a dotted line's dots, and from one to the next, on screen
local DASH_SIZE, DASH_STEP = 10, 17   -- a flight's dashes: their length, and from one to the next
local MAX_DOTS = 1500                -- on a long route zoomed in they are further apart, to stay under this
local GREY = { 0.75, 0.75, 0.75 }    -- a leg PathLab has no way for, or not yet
local PULSE_LOW, PULSE_HIGH, PULSE_SECONDS = 0.6, 0.8, 3 -- the slight pulse of one it is still to search: alpha, and how long
local WAY_WIDTH, WAY_SECONDS = 5.5, 0.5 -- PathLab's route in combat: its width on the map, and how often it's read again
local WAY_STEP = 5                   -- yards: points of it closer than this to the last are left out
local WAY_COLOR = { walk = { 0.15, 0.85, 1 }, ride = { 1, 0.62, 0.15 }, later = { 0.5, 0.47, 0.72 } } -- as PathLab's
local LATER_COLOR = { 0.07, 0.4, 0.5, 0.9 } -- its ways on foot between later stops: thin, and the same blue darkened
local WORLD = 947                    -- Azeroth's map, which OpenMap's stitched world is laid out on
local CIRCLE = "Interface\\CHARACTERFRAME\\TempPortraitAlphaMask"

-- WoW AI's colours (its table is private). These, and how pins and lines are drawn, come from
-- WoW AI's Map.lua: MIT, Copyright (c) 2026 chelinho139 (LICENSE.txt).
local KIND_COLOR = {
	ore = { 0.95, 0.6, 0.25 }, herb = { 0.35, 0.95, 0.35 }, quest = { 1, 0.85, 0 }, turnin = { 0.35, 0.8, 1 },
	kill = { 1, 0.3, 0.3 }, loot = { 1, 0.5, 0.85 }, object = { 0.8, 0.6, 1 }, explore = { 0.5, 1, 1 },
	npc = { 1, 1, 1 }, trainer = { 0.95, 0.95, 0.4 }, vendor = { 0.6, 0.95, 0.6 }, dungeon = { 1, 0.45, 0.1 },
	flight = { 0.55, 0.75, 1 }, poi = { 1, 1, 1 },
}

local state = "waiting"  -- "waiting" (not set up), "on", or "off" (reason says why)
local reason
local original           -- WoW AI's own Refresh
local theirs             -- WoW AI's overlay
local onMap, onView      -- the surfaces: { frame, pins, pinCount, lines, lineCount, trails, dots, waiting, dashes, Look, Place, look = {...} }
local current            -- the one in use, nil while WoW AI draws by itself
local viewError          -- why onView was given up, if it was
local hasWay = false     -- the last drawing had PathLab's route to the current stop
local dotted = false     -- it had WoW AI's lines dotted: with PathLab in use they aren't the way to walk
local pathsDrawn         -- PathLab.Paths() when it was drawn
local drawnAt = 0        -- when that was last drawn in combat
local callbacks = {}     -- our key for OpenMap's callbacks

local function Print(msg) print("|cff66ccff[WoW AI: Extras]|r " .. msg) end

local function Stitched() return OpenMapAPI.IsStitched() and true or false end

-- OpenMap's combat view is up. (Its controller view hides the canvas too, but isn't "stitched".)
local function InOwnView()
	return WorldMapFrame:GetCanvas():GetAlpha() < 0.01
		and not (type(OpenMapAPI.Showing) == "function" and OpenMapAPI.Showing() == "pad")
end

local function CanvasScale()
	local s = WorldMapFrame:GetCanvasScale()
	return type(s) == "number" and s > 0 and s or 1
end

---------------------------------------------------------------------------
-- WoW AI's overlay
---------------------------------------------------------------------------

-- It's a local of WoW AI's: known by the scale it notes on it each time it draws. If it hasn't
-- drawn yet it's made to, but not in combat: it sets frame levels on the canvas.
local function FindTheirs()
	if theirs then return end
	if not InCombatLockdown() then original() end
	for _, f in ipairs({ WorldMapFrame:GetCanvas():GetChildren() }) do
		if type(f.drawnScale) == "number" and f:GetScript("OnUpdate") then
			theirs = f
			return
		end
	end
end

local Refresh

-- Shows one surface and hides the other; with neither, WoW AI's overlay.
local function Use(surface)
	current = surface
	for _, s in ipairs({ onMap, onView }) do s.frame:SetShown(s == surface) end
	if theirs then theirs:SetShown(surface == nil) end
end

-- Gives everything back to WoW AI for the rest of the session.
local function TurnOff(why)
	state, reason = "off", why
	Use(nil)
	PathLab.Drop()
	if WoWAIMap.Refresh == Refresh then WoWAIMap.Refresh = original end
end

---------------------------------------------------------------------------
-- Drawing
---------------------------------------------------------------------------

local function ShowTip(self)
	GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
	GameTooltip:AddLine(self.title, 0.4, 0.8, 1)
	GameTooltip:AddLine(self.label, 1, 1, 1, true)
	GameTooltip:AddLine("Click: navigate here", 0.6, 0.6, 0.6)
	GameTooltip:Show()
end

local function NewPin(parent)
	local b = CreateFrame("Button", nil, parent)
	b:SetSize(PIN_SIZE, PIN_SIZE)
	b.ring = b:CreateTexture(nil, "ARTWORK")
	b.ring:SetPoint("CENTER")
	b.ring:SetSize(PIN_SIZE + 4, PIN_SIZE + 4)
	b.ring:SetTexture(CIRCLE)
	b.dot = b:CreateTexture(nil, "OVERLAY")
	b.dot:SetAllPoints()
	b.dot:SetTexture(CIRCLE)
	b.num = b:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	b.num:SetPoint("CENTER")
	b.num:SetTextColor(0, 0, 0)
	b:RegisterForClicks("LeftButtonUp")
	b:SetScript("OnEnter", ShowTip)
	b:SetScript("OnLeave", function() GameTooltip:Hide() end)
	b:SetScript("OnClick", function(self) WoWAIMap.Navigate(self.layer, self.index) end)
	return b
end

-- OpenMap doesn't let a frame level on the canvas change in combat, so neither do we:
-- PLAYER_REGEN_ENABLED draws again. onView isn't on the canvas.
local function SetLevel(surface, frame, level)
	if frame:GetFrameLevel() ~= level and (surface == onView or not InCombatLockdown()) then frame:SetFrameLevel(level) end
end

local function AddPin(s, layer, index, u, v, color, isCurrent)
	s.pinCount = s.pinCount + 1
	local b = s.pins[s.pinCount]
	if not b then
		b = NewPin(s.frame)
		s.pins[s.pinCount] = b
	end
	local label, ring = layer.points[index][4], isCurrent and 1 or 0
	b.u, b.v = u, v
	b.title, b.label = layer.title or layer.name, (label and label ~= "") and label or layer.name
	b.layer, b.index = layer.name, index
	b.dot:SetVertexColor(color[1], color[2], color[3], 1)
	b.ring:SetVertexColor(ring, ring, ring, 0.9)
	b.num:SetText(layer.ordered and tostring(index) or "")
	SetLevel(s, b, s.frame:GetFrameLevel() + (isCurrent and CURRENT_LEVEL or PIN_LEVEL))
end

-- width: of PathLab's way; without it, WoW AI's.
local function AddLine(s, u1, v1, u2, v2, color, width)
	s.lineCount = s.lineCount + 1
	local l = s.lines[s.lineCount]
	if not l then
		l = s.frame:CreateLine(nil, "ARTWORK")
		s.lines[s.lineCount] = l
	end
	l.u1, l.v1, l.u2, l.v2, l.width = u1, v1, u2, v2, width or LINE_WIDTH
	l:SetColorTexture(color[1], color[2], color[3], color[4] or 0.75)
end

-- A point in the world, in yards, on the stitched world.
local function FromYards(continent, p)
	local x, y = OpenMapAPI.CanvasFromWorldPos(continent, p.x, p.y)
	if x then return OpenMapAPI.WorldFromMap(WorldMapFrame:GetMapID(), x, y) end
end

-- From stop a to stop b: the way PathLab found, if there is one, or a straight line. With PathLab in
-- use a way on foot is solid, a flight dashed, and a straight line dotted: grey if PathLab was to
-- find the way, and pulsing until it has looked.
local function AddLeg(s, a, b, u1, v1, u2, v2, color)
	if not dotted then return AddLine(s, u1, v1, u2, v2, color) end
	local trail = { color = PathLab.Full() and GREY or color, points = { { u1, v1 } }, waiting = PathLab.Waiting(a, b) }
	local points, walked = trail.points, false
	PathLab.Safely(function()
		local path = PathLab.Path(a, b)
		if not path then return end
		for _, p in ipairs(path.points) do
			local u, v = FromYards(path.map, p)
			if u then points[#points + 1] = { u, v } end
		end
		walked = not path.flight
		if path.flight then trail.dashed, trail.color = true, color end
	end)
	points[#points + 1] = { u2, v2 }
	if not walked then
		s.trails[#s.trails + 1] = trail
		return
	end
	for i = 2, #points do
		AddLine(s, points[i - 1][1], points[i - 1][2], points[i][1], points[i][2], LATER_COLOR)
	end
end

-- A layer's pins and lines, at their points on the stitched world. Layout puts them on screen.
local function AddLayer(s, layer, nav)
	local prev, prevU, prevV, first, firstU, firstV, firstColor
	for i, p in ipairs(layer.points) do
		local u, v = OpenMapAPI.WorldFromMap(p[1], p[2] / 100, p[3] / 100)
		if u then
			local color = KIND_COLOR[p[5]] or KIND_COLOR.poi
			local isCurrent = nav and nav.layer == layer.name and nav.index == i
			-- (PathLab's way there takes the place of the line to the current stop)
			if layer.ordered and prevU and not (isCurrent and hasWay) then AddLeg(s, prev, p, prevU, prevV, u, v, color) end
			AddPin(s, layer, i, u, v, color, isCurrent)
			prev, prevU, prevV = p, u, v
			if not first then first, firstU, firstV, firstColor = p, u, v, color end
		else
			prevU = nil -- a point off the stitched world breaks the line
		end
	end
	if layer.loop and layer.ordered and prevU and #layer.points > 2 then
		AddLeg(s, prev, first, prevU, prevV, firstU, firstV, firstColor)
	end
end

-- PathLab's route, for combat: its own line is on the canvas OpenMap hides then.
local function AddWay(s, legs)
	for _, leg in ipairs(legs) do
		local color = WAY_COLOR[leg.kind == "ride" and "ride" or leg.later and "later" or "walk"]
		local last, count, prevU, prevV = nil, #leg.points, nil, nil
		for i, p in ipairs(leg.points) do
			if not last or i == count or (p.x - last.x) ^ 2 + (p.y - last.y) ^ 2 >= WAY_STEP ^ 2 then
				local u, v = FromYards(i == count and leg.endMap or leg.map, p)
				if u and prevU then AddLine(s, prevU, prevV, u, v, color, WAY_WIDTH) end
				last, prevU, prevV = p, u, v
			end
		end
	end
end

-- Has what the surface is laid out by changed? Notes what it is now.
local function Moved(s)
	local moved = false
	for i, value in ipairs({ s.Look() }) do
		if s.look[i] ~= value then s.look[i], moved = value, true end
	end
	return moved
end

-- Textures or lines that are used again: New makes one more.
local function NewPool(New) return { New = New, used = 0 } end

local function Take(pool)
	pool.used = pool.used + 1
	local item = pool[pool.used]
	if not item then
		item = pool.New()
		pool[pool.used] = item
	end
	item:Show()
	return item
end

local function HideAll(pool)
	for i = 1, pool.used do pool[i]:Hide() end
	pool.used = 0
end

-- Gives the place at a distance along a trail; to be asked for ever greater ones.
local function Along(points)
	local i, start = 2, 0
	return function(distance)
		while i < #points and distance > start + points[i].length do
			start, i = start + points[i].length, i + 1
		end
		local a, b = points[i - 1], points[i]
		local part = b.length > 0 and math.min(1, (distance - start) / b.length) or 0
		return a.x + part * (b.x - a.x), a.y + part * (b.y - a.y)
	end
end

-- The dots or dashes of the trails, evenly spaced along each, round its corners too.
local function LayoutTrails(s, scale)
	local pools, before = { s.dots, s.waiting, s.dashes }, {}
	for i, pool in ipairs(pools) do before[i], pool.used = pool.used, 0 end
	local total = 0
	for _, trail in ipairs(s.trails) do
		trail.length = 0
		for i, p in ipairs(trail.points) do
			p.x, p.y = s.Place(p[1], p[2])
			local last = trail.points[i - 1]
			p.length = last and math.sqrt((p.x - last.x) ^ 2 + (p.y - last.y) ^ 2) or 0
			trail.length = trail.length + p.length
		end
		total = total + trail.length
	end
	local spread = math.max(1, total / MAX_DOTS / (DOT_GAP * scale)) * scale
	for _, trail in ipairs(s.trails) do
		local color, At = trail.color, Along(trail.points)
		if trail.dashed then
			local step = DASH_STEP * spread
			for k = 1, math.floor(trail.length / step) do
				local x1, y1 = At((k - 1) * step)
				local x2, y2 = At((k - 1) * step + DASH_SIZE * spread)
				local dash = Take(s.dashes)
				dash:SetColorTexture(color[1], color[2], color[3], 0.85)
				dash:SetThickness(LINE_WIDTH * scale)
				dash:SetStartPoint("TOPLEFT", s.frame, x1, -y1)
				dash:SetEndPoint("TOPLEFT", s.frame, x2, -y2)
			end
		else
			local gap = DOT_GAP * spread
			for k = 1, math.floor(trail.length / gap) do
				local x, y = At((k - 0.5) * gap)
				local dot = Take(trail.waiting and s.waiting or s.dots)
				dot:SetVertexColor(color[1], color[2], color[3], 0.85)
				dot:SetSize(DOT_SIZE * scale, DOT_SIZE * scale)
				dot:ClearAllPoints()
				dot:SetPoint("CENTER", s.frame, "TOPLEFT", x, -y)
			end
		end
	end
	for i, pool in ipairs(pools) do
		for k = pool.used + 1, before[i] do pool[k]:Hide() end
	end
end

-- One alpha for all the dots that wait, slowly up and down.
local function Pulse(s)
	if s.waiting.used == 0 then return end
	local part = (1 + math.sin(GetTime() * 2 * math.pi / PULSE_SECONDS)) / 2
	s.waiting.frame:SetAlpha(PULSE_LOW + part * (PULSE_HIGH - PULSE_LOW))
end

-- Everything put where the view has it. Off the view is fine: it's clipped there. Sizes are
-- divided by the surface's scale, to stay the same on screen at any zoom.
local function Layout(s)
	local frame, Place, scale = s.frame, s.Place, 1 / s.Scale()
	for i = 1, s.pinCount do
		local b = s.pins[i]
		local x, y = Place(b.u, b.v)
		b:SetScale(scale)
		b:ClearAllPoints()
		b:SetPoint("CENTER", frame, "TOPLEFT", x / scale, -y / scale)
		b:Show()
	end
	for i = 1, s.lineCount do
		local l = s.lines[i]
		local x1, y1 = Place(l.u1, l.v1)
		local x2, y2 = Place(l.u2, l.v2)
		l:SetThickness(l.width * scale)
		l:SetStartPoint("TOPLEFT", frame, x1, -y1)
		l:SetEndPoint("TOPLEFT", frame, x2, -y2)
		l:Show()
	end
	LayoutTrails(s, scale)
	Pulse(s)
end

-- Only the way's lines are changed: hiding the pins would lose a click or a tooltip on one.
local function DrawWay(s, legs)
	for i = s.ownLines + 1, s.lineCount do s.lines[i]:Hide() end
	s.lineCount, drawnAt = s.ownLines, GetTime()
	PathLab.Safely(AddWay, s, legs)
end

-- samePins: they are the ones there already, and aren't hidden first, for the reason above.
local function Draw(s, samePins)
	Use(s)
	s.Raise()
	if not samePins then
		for i = 1, s.pinCount do s.pins[i]:Hide() end
	end
	for i = 1, s.lineCount do s.lines[i]:Hide() end
	HideAll(s.dots)
	HideAll(s.waiting)
	HideAll(s.dashes)
	s.pinCount, s.lineCount, s.trails = 0, 0, {}
	Moved(s)
	local db = WoWAIMapDB
	local way = PathLab.Route()
	hasWay, dotted, pathsDrawn = way ~= nil, PathLab.InUse(), PathLab.Paths()
	PathLab.Search()
	if not WorldMapFrame:GetMapID() or not db or not db.map then return end
	for _, layer in ipairs(db.map.layers or {}) do
		if not (db.hidden and db.hidden[layer.name]) then AddLayer(s, layer, db.nav) end
	end
	s.ownLines = s.lineCount
	if way and s == onView then DrawWay(s, way) end
	Layout(s)
end

local function NewSurface(frame)
	local function NewDots(parent)
		return NewPool(function()
			local dot = parent:CreateTexture(nil, "ARTWORK")
			dot:SetTexture(CIRCLE)
			return dot
		end)
	end
	local waitingFrame = CreateFrame("Frame", nil, frame) -- of their own, to pulse together
	waitingFrame:SetAllPoints()
	local waiting = NewDots(waitingFrame)
	waiting.frame = waitingFrame
	return {
		frame = frame, pins = {}, pinCount = 0, lines = {}, lineCount = 0, trails = {}, look = {},
		dots = NewDots(frame), waiting = waiting, dashes = NewPool(function() return frame:CreateLine(nil, "ARTWORK") end),
	}
end

local function BuildOnMap()
	local canvas = WorldMapFrame:GetCanvas()
	local s = NewSurface(CreateFrame("Frame", nil, canvas))
	s.frame:SetAllPoints(canvas)
	s.Scale = CanvasScale
	function s.Look() return WorldMapFrame:GetMapID(), canvas:GetWidth(), canvas:GetHeight(), CanvasScale() end
	function s.Place(u, v)
		local x, y = OpenMapAPI.MapFromWorld(s.look[1], u, v)
		return x * s.look[2], y * s.look[3]
	end
	function s.Raise()
		local top = OpenMapAPI.ArtTopLevel()
		if type(top) == "number" then SetLevel(s, s.frame, top + ABOVE_ART) end
	end
	return s
end

-- The view's centre is the world point u, v; at zoom 1 the whole world just fits it.
local function BuildOnView()
	local view = WorldMapFrame.ScrollContainer
	local layers = C_Map.GetMapArtLayers(WORLD)
	local art = layers and layers[1]
	local clip = CreateFrame("Frame", nil, view or WorldMapFrame)
	clip:SetAllPoints()
	clip:SetClipsChildren(true)
	local s = NewSurface(CreateFrame("Frame", nil, clip))
	s.frame:SetAllPoints(clip)
	if not view or not art or type(OpenMapAPI.GetView) ~= "function" then viewError = "not available in this version" end
	function s.Scale() return 1 end
	function s.Look()
		local u, v, zoom = OpenMapAPI.GetView()
		return u, v, zoom, view:GetWidth(), view:GetHeight()
	end
	function s.Place(u, v)
		local look = s.look
		local w, h = look[4], look[5]
		local px = math.min(w / art.layerWidth, h / art.layerHeight) * look[3]
		return w / 2 + (u - look[1]) * art.layerWidth * px, h / 2 + (v - look[2]) * art.layerHeight * px
	end
	function s.Raise()
		if clip:GetFrameStrata() ~= VIEW_STRATA then clip:SetFrameStrata(VIEW_STRATA) end
		SetLevel(s, clip, VIEW_LEVEL)
		SetLevel(s, s.frame, VIEW_LEVEL + 1)
	end
	return s
end

-- An error of ours must not reach WoW AI, which calls Refresh while it handles the agent's reply.
-- Reported once. In the combat view only that is given up; elsewhere WoW AI draws by itself again.
local function Safely(fn)
	local ok, err = pcall(fn)
	if ok then return end
	if current == onView then
		viewError = tostring(err)
		Use(onMap) -- (unseen until combat ends, and drawn again then)
		Print("can't show routes in combat after an error. /ai-extras openmap says more.")
	else
		TurnOff("an error: " .. tostring(err))
		Print("stopped after an error; WoW AI draws its own map again. /ai-extras openmap says more.")
	end
	geterrorhandler()(err)
end

local function Wanted() return InOwnView() and not viewError and onView or onMap end

-- The view moved, or OpenMap changed what's under it. On the map: it puts another map underneath a
-- moment after a zoom or a pan, telling us of the map before it sets that map's scale, which can be
-- several times the last. Followed at once (OnCanvasScaleChanged), or a frame shows with the pins at
-- the wrong size. Each frame too: for combat's view, and for a change nothing tells of.
local function Follow()
	if state ~= "on" or not current or not WorldMapFrame:IsShown() then return end
	if not Stitched() then return Refresh() end
	Safely(function()
		if Wanted() ~= current then return Draw(Wanted()) end
		local moved = Moved(current)
		if current == onView and hasWay and GetTime() - drawnAt >= WAY_SECONDS then
			-- It starts at the player, so it changes as they walk.
			local way = PathLab.Route()
			if not way then return Draw(current) end
			DrawWay(current, way)
			moved = true
		end
		if moved then Layout(current) end
		Pulse(current)
	end)
end

-- In place of WoWAIMap.Refresh.
function Refresh()
	if state ~= "on" then return original() end
	PathLab.Guide()
	if not WorldMapFrame:IsShown() then return end
	if not Stitched() then
		Use(nil)
		return original()
	end
	Safely(function()
		FindTheirs()
		Draw(Wanted())
	end)
end

-- PathLab's route came or went, or PathLab was switched on or off: the straight line to the current
-- stop goes or comes back, and WoW AI's lines are dotted or not. Or it found a way between later stops.
local function WayChanged()
	if state ~= "on" or not current or not WorldMapFrame:IsShown() then return end
	if (PathLab.Route() ~= nil) ~= hasWay or PathLab.InUse() ~= dotted then return Refresh() end
	if PathLab.Paths() ~= pathsDrawn and Stitched() then
		Safely(function() Draw(Wanted(), Wanted() == current) end)
	end
end

---------------------------------------------------------------------------
-- Setup and /ai-extras openmap
---------------------------------------------------------------------------

-- What's missing for this addon to work, or nil.
local function Missing()
	local wm, om = WoWAIMap, OpenMapAPI
	if type(wm) ~= "table" or type(wm.Refresh) ~= "function" or type(wm.Navigate) ~= "function" then
		return "this version of WoW AI has changed its map functions"
	end
	if type(om) ~= "table" or om.major ~= 1 then return "this version of OpenMap has a different interface" end
	for _, name in ipairs({ "IsStitched", "ArtTopLevel", "WorldFromMap", "MapFromWorld", "RegisterCallback" }) do
		if type(om[name]) ~= "function" then return "this version of OpenMap has no " .. name end
	end
end

local function Setup()
	if state ~= "waiting" or not WorldMapFrame or not WorldMapFrame.GetCanvas then return end
	if OpenMapAPI == nil then
		state, reason = "off", "OpenMap isn't installed or enabled, so WoW AI draws its routes itself"
		return
	end
	reason = Missing()
	if reason then
		state = "off"
		Print("not active: " .. reason .. ".")
		return
	end
	state = "on"
	onMap, onView = BuildOnMap(), BuildOnView()
	Use(nil)
	CreateFrame("Frame", nil, WorldMapFrame):SetScript("OnUpdate", Follow)
	original = WoWAIMap.Refresh
	WoWAIMap.Refresh = Refresh
	-- WoW AI hooked these with its own function, so replacing it doesn't reach them.
	local function Changed() if state == "on" then Refresh() end end
	hooksecurefunc(WorldMapFrame, "OnMapChanged", Changed)
	WorldMapFrame:HookScript("OnShow", Changed)
	if WorldMapFrame.OnCanvasScaleChanged then hooksecurefunc(WorldMapFrame, "OnCanvasScaleChanged", Follow) end
	OpenMapAPI.RegisterCallback(callbacks, "OpenMap_StitchedChanged", Changed)
	Changed()
end

-- /ai-extras openmap <msg> (Commands.lua), in lower case. False if there is no such setting.
function ns.OpenMapCommand(msg)
	local switch = msg:match("^pathlab%s+(%a+)$")
	if switch == "on" or switch == "off" then
		if state == "on" and PathLab.Switch(switch == "on") then
			Print("PathLab: " .. PathLab.Status())
		else
			Print("PathLab can't be used now. /ai-extras openmap says more.")
		end
		return
	end
	if switch == "full" or switch == "current" then
		if state == "on" and PathLab.SwitchFull(switch == "full") then
			Print(switch == "full" and "PathLab's ways and flights are shown to the coming stops too, as they are found."
				or "PathLab's way is shown to the current stop only.")
			if not PathLab.InUse() then Print("PathLab: " .. PathLab.Status()) end
		else
			Print("PathLab can't be used for that now. /ai-extras openmap says more.")
		end
		return
	end
	if msg ~= "" then return false end
	if state ~= "on" then
		Print("OpenMap: " .. state .. (reason and (": " .. reason) or ""))
		return
	end
	Print(string.format("OpenMap: on. Its map in use: %s, map %s, scale %.2f",
		Stitched() and "yes" or "no", tostring(WorldMapFrame:GetMapID()), CanvasScale()))
	Print(string.format("on the map: %d pin(s), %d line(s). Levels: art %s, ours %s, WoW AI's %s", onMap.pinCount, onMap.lineCount + #onMap.trails,
		tostring(OpenMapAPI.ArtTopLevel()), onMap.frame:GetFrameLevel(), theirs and theirs:GetFrameLevel() or "not found"))
	Print("in combat: " .. (viewError or string.format("%d pin(s), %d line(s) last drawn%s", onView.pinCount, onView.lineCount + #onView.trails,
		current == onView and ", showing now" or "")))
	local later = PathLab.LaterStatus()
	if later then Print("Later stops: " .. later) end
	local pathlab = PathLab.Status()
	if pathlab then Print("PathLab: " .. pathlab) end
end

local ev = CreateFrame("Frame")
ev:RegisterEvent("PLAYER_LOGIN")
ev:RegisterEvent("PLAYER_ENTERING_WORLD")
ev:RegisterEvent("ADDON_LOADED")
ev:RegisterEvent("PLAYER_REGEN_ENABLED")
ev:SetScript("OnEvent", function(_, event, arg1)
	if event == "PLAYER_REGEN_ENABLED" then
		-- Next frame: OpenMap puts its map back as combat ends.
		if state == "on" then C_Timer.After(0, Refresh) end
	elseif event == "PLAYER_ENTERING_WORLD" then
		C_Timer.After(0, function() if state == "on" then PathLab.Start(WayChanged) end end)
	elseif event == "PLAYER_LOGIN" or arg1 == "Blizzard_WorldMap" then
		Setup()
	end
end)
