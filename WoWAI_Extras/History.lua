-- The character's completed quests, for the agent to look up: it can't ask the game, but it can read
-- this add-on's saved file. The game writes that only at a /reload, logout or exit, so the quests
-- completed since then go along with the game details WoW AI sends. The two together are the whole list.
--
-- In the file: WoWAIExtrasDB.completed["Name on Realm"] = { saved = when, count = how many,
-- quests = { "2,5,6,...", ... } }, quest IDs from low to high. The name is as in WoW AI's details.
--
-- What it relies on:
--   C_QuestLog.GetAllCompletedQuestIDs(), the game's own answer
--   WoWAI.GameContext(): the text WoW AI sends the agent

local _, ns = ...

local PER_LINE = 60     -- IDs: lines much longer than this get cut by the tools agents read files with
local MAX_IDS = 200     -- bytes of IDs in the details (WoW AI's bridge cuts those at 2000 in all)

local inFile            -- the IDs the file on disk has, as a set; nil if it has none for this character
local savedAt           -- when it was written
local started = false

local function Print(msg) print("|cff66ccff[WoW AI: Extras]|r " .. msg) end

local function Me()
	local name, realm = UnitName("player"), GetRealmName()
	return name .. ((realm and realm ~= "") and " on " .. realm or "")
end

-- The game's list from low to high, or nil without one.
local function Live()
	local ids = C_QuestLog.GetAllCompletedQuestIDs()
	if type(ids) ~= "table" or #ids == 0 then return end
	table.sort(ids)
	return ids
end

-- Into the table the game will write. Without an answer from the game, what is there stays.
local function Keep(ids)
	if not ids then return end
	local lines = {}
	for i = 1, #ids, PER_LINE do
		lines[#lines + 1] = table.concat(ids, ",", i, math.min(i + PER_LINE - 1, #ids))
	end
	WoWAIExtrasDB.completed[Me()] = { saved = date("%Y-%m-%d %H:%M"), count = #ids, quests = lines }
end

-- What the game counts as completed and the file doesn't have.
local function Since(ids)
	local new = {}
	for _, id in ipairs(ids) do
		if not inFile[id] then new[#new + 1] = id end
	end
	return new
end

local function Start()
	WoWAIExtrasDB = WoWAIExtrasDB or {}
	WoWAIExtrasDB.completed = WoWAIExtrasDB.completed or {}
	-- As loaded, this is what the file has. Keep replaces it, so it is noted first.
	local mine = WoWAIExtrasDB.completed[Me()]
	if mine then
		inFile, savedAt = {}, mine.saved
		for _, line in ipairs(mine.quests) do
			for id in line:gmatch("%d+") do inFile[tonumber(id)] = true end
		end
	end
	started = true
	Keep(Live())
end

-- The line for the agent, or nil if the file has it all.
local function ForAgent()
	local ids = Live()
	if not ids then return end
	Keep(ids)
	if not inFile then return "Completed quests: not in the history file yet; it is written at the player's next /reload or logout." end
	local new = Since(ids)
	if #new == 0 then return end
	local list, n = "", 0
	for _, id in ipairs(new) do
		local more = (n > 0 and "," or "") .. id
		if #list + #more > MAX_IDS then break end
		list, n = list .. more, n + 1
	end
	return "Quests completed since the history file was saved (ids): " .. list
		.. (n < #new and " and " .. #new - n .. " more not listed; a /reload by the player updates the file" or "")
end

-- An error here must not get in the way of a message, or of the game saving.
local function Safely(fn)
	local ok, result = pcall(fn)
	if ok then return result end
	geterrorhandler()(result)
end

local frame = CreateFrame("Frame")
frame:RegisterEvent("PLAYER_LOGIN")
frame:RegisterEvent("PLAYER_LOGOUT") -- also before a /reload; the file is written right after it
frame:SetScript("OnEvent", function(_, event)
	if event == "PLAYER_LOGIN" then
		Safely(Start)
	elseif started then
		Safely(function() Keep(Live()) end)
	end
end)

if type(WoWAI) == "table" and type(WoWAI.GameContext) == "function" then
	local original = WoWAI.GameContext
	function WoWAI.GameContext(...)
		local text = original(...)
		if started and type(text) == "string" and text ~= "" then
			local line = Safely(ForAgent)
			if line then text = text .. "\n" .. line end
		end
		return text
	end
end

-- /ai-extras quests
function ns.HistoryCommand(rest)
	if rest ~= "" then return false end
	local ids = started and Live()
	if not ids then
		Print("the game gives no list of completed quests.")
	elseif not inFile then
		Print(#ids .. " quests completed. The file for the agent has none yet: type /reload once.")
	else
		Print(#ids .. " quests completed. " .. #Since(ids) .. " of them since the file for the agent was saved ("
			.. tostring(savedAt) .. "); those go with the game details.")
	end
end
