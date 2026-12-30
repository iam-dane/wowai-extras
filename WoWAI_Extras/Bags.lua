-- "#bags" (or "#bag") in a message to WoW AI attaches what is in the player's bags: the free
-- slots, and each item's name, count and quality, with quest items marked. A message without it
-- is left as it is.
--
-- It only reads: nothing here moves, uses, sells or deletes an item. The bank and the keyring are
-- left out.
--
-- WoWAI.Send runs WoWAI.ExpandLinks on a message as it goes out, after it has checked that no reply
-- is pending and that the bridge is connected. The list is added there, so a draft, or a message
-- that waits in the input box, stays as it was typed, and gets the bags as they are once it is sent.
--
-- What it relies on:
--   WoWAI.ExpandLinks(text) returning the text to send and a number; WoWAI_Codec.MAX_PAYLOAD
--   C_Container: GetContainerNumSlots, GetContainerNumFreeSlots, GetContainerItemInfo, GetContainerItemQuestInfo

local RESERVED = 300       -- bytes of MAX_PAYLOAD that WoWAI.Send keeps from the text
local NOTE_ROOM = 80       -- bytes kept for Note
local HEADER = "\n\n--- My bags ---\n"
local UNKNOWN = 99         -- an item without a quality: listed last
local QUALITY = { [0] = "Poor", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Artifact", "Heirloom" }

local function Print(msg) print("|cff66ccff[WoW AI: Extras]|r " .. msg) end

local function Note(n) return "\n(Shortened to fit: " .. n .. " more, of the highest quality, not listed.)" end

local function Asked(text)
	for word in text:lower():gmatch("%S+") do
		local tag = word:match("^%p*#(%a+)%p*$")
		if tag == "bags" or tag == "bag" then return true end
	end
	return false
end

-- The link's name has an item's suffix ("of the Bear"). Without its textures, if any.
local function NameOf(info)
	local name = (info.hyperlink or ""):match("|h%[(.-)%]|h")
	name = name and name:gsub("|A.-|a", ""):gsub("|T.-|t", ""):gsub("%s+$", "")
	if name and name ~= "" then return name end
	if info.itemName and info.itemName ~= "" then return info.itemName end
	return "item " .. tostring(info.itemID)
end

-- The items, stacks merged, from the lowest quality up; the slots, the free ones, and how many
-- of those are in bags that don't take just any item.
local function Read()
	local items, byKey, slots, free, special = {}, {}, 0, 0, 0
	for bag = 0, NUM_TOTAL_EQUIPPED_BAG_SLOTS or 5 do
		local size = C_Container.GetContainerNumSlots(bag) or 0
		local empty = 0
		for slot = 1, size do
			local info = C_Container.GetContainerItemInfo(bag, slot)
			if info then
				local quest = C_Container.GetContainerItemQuestInfo(bag, slot)
				local isQuest = quest and (quest.isQuestItem or quest.questID) and true or false
				local name, quality = NameOf(info), info.quality or UNKNOWN
				local key = quality .. (isQuest and "q" or "-") .. name
				local item = byKey[key]
				if not item then
					item = { name = name, quality = quality, quest = isQuest, count = 0 }
					byKey[key] = item
					items[#items + 1] = item
				end
				item.count = item.count + (info.stackCount or 1)
			else
				empty = empty + 1
			end
		end
		slots, free = slots + size, free + empty
		if empty > 0 then
			local _, family = C_Container.GetContainerNumFreeSlots(bag)
			if bag == 5 or (family or 0) ~= 0 then special = special + empty end
		end
	end
	table.sort(items, function(a, b)
		if a.quality ~= b.quality then return a.quality < b.quality end
		if a.name ~= b.name then return a.name < b.name end
		return a.quest and not b.quest
	end)
	return items, slots, free, special
end

-- The list in at most room bytes, or nil if not even its start fits.
local function List(room)
	local items, slots, free, special = Read()
	if slots == 0 then error("no bags found") end
	local out = HEADER .. free .. " of " .. slots .. " slots free"
	if special > 0 then out = out .. " (" .. special .. " of them only for certain items)" end
	if #items == 0 then out = out .. "\nNo items." end
	-- fits: the list as far as it goes with room for Note, should the whole be too long.
	local fits, listed = #out + NOTE_ROOM <= room and out or nil, 0
	local quality
	for i, item in ipairs(items) do
		local entry = item.name .. (item.count > 1 and " x" .. item.count or "") .. (item.quest and " [quest]" or "")
		out = out .. (item.quality == quality and "; " or "\n" .. (QUALITY[item.quality] or "Other") .. ": ") .. entry
		quality = item.quality
		if fits and #out + NOTE_ROOM <= room then fits, listed = out, i end
	end
	if #out <= room then return out end
	return fits and fits .. Note(#items - listed)
end

if type(WoWAI) ~= "table" or type(WoWAI.ExpandLinks) ~= "function"
	or type(WoWAI_Codec) ~= "table" or type(WoWAI_Codec.MAX_PAYLOAD) ~= "number" then
	Print("#bags doesn't work with this version of WoW AI.")
	return
end

local original = WoWAI.ExpandLinks
function WoWAI.ExpandLinks(text, ...)
	local out, links = original(text, ...)
	if type(text) ~= "string" or type(out) ~= "string" or not Asked(text) then return out, links end
	local room = WoWAI_Codec.MAX_PAYLOAD - RESERVED - #out
	if room < 0 then return out, links end -- too long already: WoW AI says so, and doesn't send it
	-- An error here must not keep the message from being sent.
	local ok, list = pcall(List, room)
	if ok and list then return out .. list, links end
	local why = ok and "the message leaves no room for them" or "they couldn't be read"
	Print("your bags weren't attached: " .. why .. ".")
	if not ok then geterrorhandler()(list) end
	local note = "\n\n(My bags aren't attached: " .. why .. ".)"
	return #note <= room and out .. note or out, links
end
