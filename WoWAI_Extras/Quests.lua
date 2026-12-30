-- "#quests" (or "#quest") in a message to WoW AI attaches which quests of the zone the player is in
-- are done and which aren't; "#quests:felwood" those of another zone. For quests linked in such a
-- message it says whether they are done, whatever their zone. Other messages are left as they are.
--
-- Whether a quest is done is always the game's answer. The names, levels and zones are Quest
-- Completist's; without it only linked quests can be answered. Its own ticks aren't taken for done:
-- it also ticks quests that another choice has closed. Those are counted, but not listed.
--
-- The text is added as the message goes out, in WoWAI.ExpandLinks: see Bags.lua.
--
-- What it relies on:
--   WoWAI.ExpandLinks(text) returning the text to send and a number; WoWAI_Codec.MAX_PAYLOAD
--   C_QuestLog: IsQuestFlaggedCompleted, GetLogIndexForQuestID; C_Map: GetBestMapForUnit, GetMapInfo
--   Quest Completist: qcQuestDatabase[id] = { name, level, category, type, faction, race, class },
--   qcQuestCategories, qcAreaIDToCategoryID, and if there: qcCategoryName, qcFactionBits, qcRaceBits,
--   qcClassBits, qcUnavailableQuests, qcQuestHoliday, qcQuestProfession, qcCharacterCompletions

local RESERVED = 300              -- bytes of MAX_PAYLOAD that WoWAI.Send keeps from the text
local RECURRING = 2 + 4 + 128     -- Quest Completist's types: repeatable, daily, weekly
local MAX_ZONE_WORDS = 4
local NONE = {}

local function Print(msg) print("|cff66ccff[WoW AI: Extras]|r " .. msg) end

local function Plain(s) return (s:lower():gsub("[%s%p]", "")) end

-- What the message asks for: a list with, for each tag, the words after its colon, or false for the
-- player's own zone. Nil without a tag.
local function Asked(text)
	local asked
	for from, word in text:gmatch("()(%S+)") do
		local tag, colon = word:lower():match("^%p*#(%a+)()")
		if tag == "quests" or tag == "quest" then
			local rest = word:sub(colon)
			if rest:match("^:%p*[^%s%p]") then
				local words = {}
				for w in text:sub(from + colon):gmatch("%S+") do
					words[#words + 1] = Plain(w)
					if #words == MAX_ZONE_WORDS then break end
				end
				asked = asked or {}
				asked[#asked + 1] = words
			elseif rest:match("^%p*$") then
				asked = asked or {}
				asked[#asked + 1] = false
			end
		end
	end
	return asked
end

-- Quest Completist's categories by a test of their plain names, English or the client's:
-- { name = English name, [category] = true }, and the names of all that passed.
local function Categories(Test)
	local found, names = nil, {}
	for _, c in ipairs(qcQuestCategories) do
		local id, name = c[1], c[2]
		local own = qcCategoryName and qcCategoryName(id)
		if Test(Plain(name)) or (own and Test(Plain(own))) then
			if not found or found.name ~= name then names[#names + 1] = name end
			found = found or { name = name }
			if found.name == name then found[id] = true end
		end
	end
	return found, names
end

local function Exactly(want)
	return function(name) return name == want or name == "the" .. want end
end

-- The zone those words start with, as Categories gives it; or nil and why not.
local function ZoneNamed(words)
	for n = #words, 1, -1 do
		local found = Categories(Exactly(table.concat(words, "", 1, n)))
		if found then return found end
	end
	local want = words[1]
	local found, names = Categories(function(name) return #want >= 3 and name:find(want, 1, true) ~= nil end)
	if #names == 1 then return found end
	if #names > 1 then return nil, "\"" .. want .. "\" could be " .. table.concat(names, ", ") end
	return nil, "there is no zone \"" .. want .. "\" in Quest Completist"
end

-- By name first: a dungeon's map leads to the zone around it.
local function ZoneHere()
	local zone = GetRealZoneText and GetRealZoneText() or ""
	local found = zone ~= "" and Categories(Exactly(Plain(zone)))
	if found then return found end
	local map = C_Map.GetBestMapForUnit("player")
	for _ = 1, 10 do
		if not map or map == 0 then break end
		local id = qcAreaIDToCategoryID[map]
		if id then
			for _, c in ipairs(qcQuestCategories) do
				if c[1] == id then return { name = c[2], [id] = true } end
			end
		end
		local info = C_Map.GetMapInfo(map)
		map = info and info.parentMapID
	end
	return nil, "Quest Completist has no list for " .. (zone ~= "" and zone or "this place")
end

local function Done(id) return C_QuestLog.IsQuestFlaggedCompleted(id) and true or false end
local function InLog(id) return (C_QuestLog.GetLogIndexForQuestID(id) or 0) > 0 end

-- Whether this character's faction, race and class may take a quest. A mask of 0 is no limit.
local function ForMe()
	local _, race = UnitRace("player")
	local _, class = UnitClass("player")
	local mine = {
		[5] = (qcFactionBits or NONE)[(UnitFactionGroup("player") or ""):upper()],
		[6] = (qcRaceBits or NONE)[(race or ""):upper()],
		[7] = (qcClassBits or NONE)[(class or ""):upper()],
	}
	return function(quest)
		for field, flag in pairs(mine) do
			local mask = quest[field] or 0
			if mask ~= 0 and bit.band(mask, flag) == 0 then return false end
		end
		return true
	end
end

-- The zone's quests: done, not done and in the log, and how many are ticked but not done.
local function Read(zone)
	local done, left, log, closed = {}, {}, {}, 0
	local Mine, byKey = ForMe(), {}
	-- The parts of a chain often share a name, and some quests are there many times: listed once, counted.
	local function Put(list, key, item)
		local same = byKey[key]
		if same then
			same.count, same.level = same.count + 1, math.max(same.level, item.level)
		else
			byKey[key], list[#list + 1] = item, item
		end
	end
	for id, quest in pairs(qcQuestDatabase) do
		if zone[quest[3]] then
			local item = { name = quest[1], level = quest[2] or 0, id = id, count = 1 }
			local recurring = bit.band(quest[4] or 0, RECURRING) ~= 0
			local tick = (qcCharacterCompletions or NONE)[id]
			if InLog(id) then
				log[#log + 1] = item
			elseif Done(id) then
				item.done = true
				Put(done, "done " .. item.name, item)
			elseif (qcUnavailableQuests or NONE)[id] or not Mine(quest) then -- not for this character
			elseif not recurring and (tick == 1 or tick == 2) then
				closed = closed + 1
			else
				item.marks = (recurring and "r" or "") .. ((qcQuestHoliday or NONE)[id] and "e" or "")
					.. ((qcQuestProfession or NONE)[id] and "p" or "")
				Put(left, item.level .. item.marks .. " " .. item.name, item)
			end
		end
	end
	return done, left, log, closed
end

local function Entry(item)
	local about = item.done and "" or (item.level > 0 and item.level or "") .. (item.marks or "")
	return item.name .. (about ~= "" and " (" .. about .. ")" or "") .. (item.count > 1 and " x" .. item.count or "")
end

-- The items in at most room bytes, by level, and how many didn't fit: those furthest from the
-- player's level.
local function Fit(items, room)
	local me = UnitLevel("player") or 0
	local function Far(item) return item.level > 0 and math.abs(item.level - me) or 0 end
	table.sort(items, function(a, b)
		local x, y = Far(a), Far(b)
		if x ~= y then return x < y end
		return a.id < b.id
	end)
	local kept, used = {}, 0
	for _, item in ipairs(items) do
		local size = #Entry(item) + 2
		if used + size > room + 2 then break end
		kept[#kept + 1], used = item, used + size
	end
	local missing = 0
	for i = #kept + 1, #items do missing = missing + items[i].count end
	table.sort(kept, function(a, b)
		if a.level ~= b.level then return a.level < b.level end
		if a.name ~= b.name then return a.name < b.name end
		return a.id < b.id
	end)
	for i, item in ipairs(kept) do kept[i] = Entry(item) end
	return table.concat(kept, "; "), missing
end

local LEFT = "\nNot done (level; r = repeatable, e = only during an event, p = needs a profession; some need an earlier quest first): "
local DONE = "\nDone: "
local function More(n) return " (shortened to fit: " .. n .. " more not listed)" end
local MORE_ROOM = #More(9999)

-- A zone in at most room bytes, or nil if not even its start fits. What's left to do gets the room
-- first, then what is done.
local function ZoneText(zone, room)
	local done, left, log, closed = Read(zone)
	local out = "\n\n--- My quests: " .. zone.name .. " ---"
	local tail = closed > 0 and "\nNot listed: " .. closed
		.. " that Quest Completist ticks but the game doesn't count as done, mostly closed by another choice." or ""
	room = room - #out - #tail - #LEFT - #DONE - 2 * MORE_ROOM
	if room < 0 then return end
	local function Add(label, items)
		local list, more = Fit(items, room)
		room = room - #list
		out = out .. label .. (#items == 0 and "none" or list) .. (more > 0 and More(more) or "")
	end
	if #log > 0 then
		room = room - 60
		if room < 0 then return end
		Add("\nIn my quest log: ", log)
	end
	Add(LEFT, left)
	Add(DONE, done)
	return out .. tail
end

-- The quests linked in the message, or nil without any.
local function LinkedText(text)
	local out, seen
	for id, name in text:gmatch("|Hquest:(%d+)[^|]*|h%[([^%]]*)%]|h") do
		id = tonumber(id)
		seen = seen or {}
		if not seen[id] then
			seen[id] = true
			out = (out or "\n\n--- Linked quests ---") .. "\n[" .. name .. "] "
				.. (InLog(id) and "in my quest log" or Done(id) and "done" or "not done")
		end
	end
	return out
end

local function HasCompletist()
	return type(qcQuestDatabase) == "table" and type(qcQuestCategories) == "table" and type(qcAreaIDToCategoryID) == "table"
end

-- What to add to the message, in at most room bytes, and a list of what couldn't be added and why.
local function Attach(text, asked, room)
	local out, problems = "", {}
	local linked = LinkedText(text)
	if linked then
		if #linked <= room then out = linked else problems[1] = "the message leaves no room for them" end
	end
	if not HasCompletist() then
		if not linked then problems[#problems + 1] = "that needs the Quest Completist add-on, except for quests linked in the message" end
		return out, problems
	end
	local zones, seen = {}, {}
	for _, words in ipairs(asked) do
		local zone, why
		if words then zone, why = ZoneNamed(words) else zone, why = ZoneHere() end
		if not zone then
			problems[#problems + 1] = why
		elseif not seen[zone.name] then
			seen[zone.name] = true
			zones[#zones + 1] = zone
		end
	end
	for i, zone in ipairs(zones) do
		local list = ZoneText(zone, math.floor((room - #out) / (#zones - i + 1)))
		if list then out = out .. list else problems[#problems + 1] = "the message leaves no room for " .. zone.name end
	end
	return out, problems
end

if type(WoWAI) ~= "table" or type(WoWAI.ExpandLinks) ~= "function"
	or type(WoWAI_Codec) ~= "table" or type(WoWAI_Codec.MAX_PAYLOAD) ~= "number" then
	Print("#quests doesn't work with this version of WoW AI.")
	return
end

local original = WoWAI.ExpandLinks
function WoWAI.ExpandLinks(text, ...)
	local out, links = original(text, ...)
	local asked = type(text) == "string" and type(out) == "string" and Asked(text)
	if not asked then return out, links end
	local room = WoWAI_Codec.MAX_PAYLOAD - RESERVED - #out
	if room < 0 then return out, links end -- too long already: WoW AI says so, and doesn't send it
	-- An error here must not keep the message from being sent.
	local ok, list, problems = pcall(Attach, text, asked, room)
	if not ok then
		geterrorhandler()(list)
		list, problems = "", { "they couldn't be read" }
	end
	out, room = out .. list, room - #list
	for _, why in ipairs(problems) do
		Print("quests not attached: " .. why .. ".")
		local note = "\n\n(Quests not attached: " .. why .. ".)"
		if #note <= room then out, room = out .. note, room - #note end
	end
	return out, links
end
