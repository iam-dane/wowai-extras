-- The parts of PathLab that its Way.lua (the public interface, the real file) calls. The way it
-- "finds" is straight from 50 yards east of the goal, in 10-yard steps.
PATHLAB = { Pathlab = {} }
local Pathlab = PATHLAB.Pathlab
local YD, lastId = 60, 0
local function None() end
Pathlab.when_placed, Pathlab.watch_state, Pathlab.set_title, Pathlab.eta, Pathlab.steps = None, None, None, None, None
function Pathlab.route_state() return Pathlab.line and "route" or "planning" end
function Pathlab.tell(event, goal) if Pathlab.listen and (goal or event == "route") then Pathlab.listen(event, goal) end end
function Pathlab.set(map, x, y, source, _, request)
	if PATHLAB.refuses then return end
	lastId = lastId + 1
	local before = Pathlab.goal
	Pathlab.goal, Pathlab.line = { id = lastId, map = map, x = x * YD, y = y * YD, from = source }, nil
	for k, v in pairs(request or {}) do Pathlab.goal[k] = v end
	if before then Pathlab.tell("replaced", before) end
	return true
end
function Pathlab.clear_route()
	local goal = Pathlab.goal
	Pathlab.goal, Pathlab.line = nil, nil
	Pathlab.tell("cleared", goal)
	return true
end
-- Searches between two points wait here until PATHLAB.Answer. A way goes round by a corner: along x, then y.
PATHLAB.asked = {}
function Pathlab.find_path(map, x1, y1, x2, y2, done)
	if PATHLAB.full then return false, "queue full" end
	table.insert(PATHLAB.asked, { map = map, x1 = x1, y1 = y1, x2 = x2, y2 = y2, done = done })
	return true
end
function PATHLAB.Answer(why)
	local q = table.remove(PATHLAB.asked, 1)
	q.done(why and { found = false, why = why } or { found = true, map = q.map, n = 3, x = { q.x1, q.x2, q.x2 }, y = { q.y1, q.y1, q.y2 } })
end
function PATHLAB.Asked()
	local out = {}
	for _, q in ipairs(PATHLAB.asked) do out[#out + 1] = string.format("%.0f,%.0f>%.0f,%.0f", q.x1 / YD, q.y1 / YD, q.x2 / YD, q.y2 / YD) end
	return table.concat(out, " ")
end
-- What the player does in PathLab, and PathLab's search ending.
function PATHLAB.Found()
	local g = Pathlab.goal
	local line = { map = g.map, n = 6, x = {}, y = {}, along = {}, at = 1, here = 0 }
	for i = 1, 6 do line.x[i], line.y[i], line.along[i] = g.x, g.y - (60 - 10 * i) * YD, (i - 1) * 10 * YD end
	line.px, line.py = line.x[1], line.y[1]
	Pathlab.line = line
	Pathlab.tell("route", g)
	PATHLAB.Tick()
end
-- Its events come a frame later, "route" at most once a second.
function PATHLAB.Tick() STUB.time = STUB.time + 2; STUB.RunTimers(); STUB.RunTimers() end
function PATHLAB.Goal()
	local g = PathlabAPI.GetGoal()
	return g and string.format("%s@%.0f,%.0f%s", g.title or "?", g.x, g.y, g.held and " held" or "") or "none"
end
