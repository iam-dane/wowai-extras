-- /ai-extras, the one command for all of this add-on's settings: /ai-extras <part> <setting>.
-- A part is added to PARTS below, with a function that gets the words after its name.

local _, ns = ...

local PARTS = { openmap = ns.OpenMapCommand, quests = ns.HistoryCommand }

local function Print(msg) print("|cff66ccff[WoW AI: Extras]|r " .. msg) end

local function Help()
	Print("commands:")
	Print("/ai-extras openmap: how routes on OpenMap's map are doing")
	Print("/ai-extras openmap pathlab on, off: use PathLab for routes, or don't")
	Print("/ai-extras openmap pathlab full, current: PathLab's ways to all the coming stops, or only to the current one")
	Print("/ai-extras quests: how many completed quests the agent can look up")
	Print("To attach bags or quests, put #bags, #quests or #quests:zone in a message to WoW AI.")
end

SLASH_WOWAIEXTRAS1 = "/ai-extras"
SlashCmdList["WOWAIEXTRAS"] = function(msg)
	local part, rest = (msg or ""):lower():match("^%s*(%S*)%s*(.-)%s*$")
	local Run = PARTS[part]
	if not Run or Run(rest) == false then
		if part ~= "" then Print("there is no \"" .. (part .. " " .. rest):gsub("%s+$", "") .. "\".") end
		Help()
	end
end
