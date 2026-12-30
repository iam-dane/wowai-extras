# WoW AI: Extras

A small add-on for World of Warcraft: Forever that adds to [WoW AI](https://github.com/chelinho139/wow-ai):

- **Bags:** put `#bags` in a message to attach what's in your bags.
- **Quests:** put `#quests` in a message to attach which of a zone's quests you've done.
- **Map:** with [OpenMap](https://github.com/openmap-world/openmap), WoW AI's routes and pins show on its seamless world map.

No other add-on's files are changed. `/ai-extras` lists its commands.

## Bags

`/ai #bags what can I delete?` sends your question with a list of what you carry: free slots, and each item's name, count and quality, with quest items marked. `#bag` works too, anywhere in the message, in WoW AI's window as well as the game chat.

- It only reads your bags. It can't move, use, sell or delete anything.
- Your bags are sent only with a message that says `#bags`. The list is added as the message goes out, and you see it in the chat window below what you typed.
- Stacks of the same item are counted together. The bank and the keyring aren't included.
- A message has room for about 2,900 characters. If the list doesn't fit, the items of the highest quality are left out and the list says how many.
- A long list can leave no room for the game details WoW AI sends along (level, place, quests). If those have changed, WoW AI sends them with a later message.

## Quests

`/ai #quests what's left here?` sends your question with the quests of the zone you're in: those done, those not done with their level, and those in your log. `#quest` works too, anywhere in the message.

- `#quests:felwood` is for another zone, `#quests:shaman` or `#quests:cooking` for class and profession quests. Part of a name is enough if only one fits. A message can have more than one.
- Quests you shift-click into a message with `#quests` are marked done or not done, whatever their zone.
- The lists need the Quest Completist add-on for the quests' names, levels and zones. Without it only linked quests work.
- Whether a quest is done comes from the game, not from Quest Completist's ticks: it also ticks quests that another choice has closed. Those are only counted.
- Quests for another faction, race or class, and quests that can't be had any more, aren't listed as not done. A quest that is listed may still need another one first.
- If the lists don't fit, what's done is shortened before what isn't, starting with the quests furthest from your level, and the message says how many are missing. With `#bags` in the same message, the bags get the room first.
- Like a long bag list, long quest lists can leave no room for the game details WoW AI sends along; those follow with a later message.

### Quest history

The agent can also look up any quest you've completed while it answers, without `#quests`, if it may read this add-on's saved file:

`World of Warcraft\_forever_\WTF\Account\<your account>\SavedVariables\WoWAI_Extras.lua`

- `WoWAIExtrasDB.completed["Name on Realm"]` has the IDs of that character's completed quests, as the game counts them. Quest Completist isn't needed.
- The game writes the file when you `/reload`, log out or exit. IDs of quests completed since then go along with the game details WoW AI sends, so there is no need to `/reload`, except once after installing. With `/wow-ai context off` they aren't sent.
- The game may not count repeatable and daily quests as completed, or only until they reset.
- `/ai-extras quests` shows how many quests are completed, and how many of those since the file was written.
- Tell the agent about the file, for example in the `CLAUDE.md` of the folder it works in, and allow it to read that folder in the bridge's `config.json`.

## Routes on OpenMap

- Routes and pins appear above OpenMap's map, across zone borders.
- They stay on the map in combat, when OpenMap switches to a map view of its own.
- Hover a pin for its label; click it to navigate there.
- `/aimap` and the navigator arrow work as before.
- When OpenMap is showing Blizzard's own map, or isn't installed, WoW AI draws its routes itself.

WoW AI 0.6.1 and later draw on OpenMap's map too, but not in combat. This add-on takes over from it there, so routes stay visible in a fight and pins follow a zoom at once.

## With PathLab

If the PathLab add-on is installed as well as OpenMap, it finds the way on foot to the route's current stop, in place of a straight line. WoW AI still decides the stops and their order.

- PathLab draws the way on the map and the minimap, by its own settings. In combat this add-on draws it on OpenMap's map.
- When the navigator moves on to the next stop, so does PathLab.
- You choose how the legs between the other stops are drawn:
  - `/ai-extras openmap pathlab full` (the default): along PathLab's ways too, for up to 10 legs after the current stop.
    - Dark solid line: a way on foot.
    - Dashes: a flight, along the path it flies. A leg is a flight when WoW AI marks both ends as flight points.
    - Grey dots, straight, with a slight pulse: PathLab is still to search this leg. It searches one leg at a time while the map is open, and not in combat.
    - Grey dots, no pulse: there is no way to show. PathLab found none on foot, the leg goes to another continent or isn't one of the next 10, or it is a flight PathLab doesn't have or between flight points it doesn't know your character has learned.
  - `/ai-extras openmap pathlab current`: straight dotted lines, in the colors of the stops.
- While PathLab is in use, the agent is told that a route only needs its real stops (one line, added to the game details WoW AI sends; `/wow-ai context` shows it). Without PathLab it isn't told, and marks as many points as before.
- If you set another destination in PathLab, or clear it there, it is left alone until you pick a WoW AI stop or get a new route.
- `/ai-extras openmap pathlab off` stops using PathLab for routes; `/ai-extras openmap pathlab on` starts again.

WoW AI's navigator arrow still points straight at the stop.

## Install

You need WoW AI installed and enabled. OpenMap, PathLab and Quest Completist are optional.

1. Copy the `WoWAI_Extras` folder into `World of Warcraft\_forever_\Interface\AddOns`.
2. Fully quit and restart the game.

### Upgrading from `WoWAI_OpenMap`

This add-on used to be called `WoWAI_OpenMap`. With the game closed:

1. Delete the old `WoWAI_OpenMap` folder from `AddOns`, or both will load.
2. To keep your settings, go to `_forever_\WTF\Account\<your account>\SavedVariables` and rename `WoWAI_OpenMap.lua` to `WoWAI_Extras.lua`. Its contents stay the same.

The command is now `/ai-extras openmap` instead of `/aiopenmap`.

To remove it, disable or delete the add-on. WoW AI then works as it did before.

## If routes don't show

Open the map, then type `/ai-extras openmap`. It says whether the add-on is on, what it last drew, and why it is off if it is. It turns itself off if:

- an update to either add-on changes something it needs
- drawing fails with an error (if that happens in combat, only drawing in combat is turned off)

## Not supported yet

- OpenMap's controller view
- Herb and ore spots from the optional `WoWAI_Nodes` add-on

## Development

`npm install`, then `npm test`. The tests run the add-on with WoW AI's real `Map.lua` and, for `#bags` and `#quests`, `WoWAI.lua`, read from the default game folder; set `WOWAI_DIR` to a different `WoWAI` folder if yours is elsewhere. The PathLab tests use the real `Way.lua` (its public interface) from the `Pathlab` folder next to it, or from `PATHLAB_DIR`, and are skipped without it. So is the test of `#quests` with Quest Completist's real quest data, from the `QuestCompletist` folder or `QUESTCOMPLETIST_DIR`. OpenMap, the rest of PathLab and the game itself are simulated.

Tested with WoW AI 0.6.0 and 0.6.1. Written against OpenMap v0.8.19.2 (API version 7) and PathLab 3.4.2 (API version 3).

## License and credits

[MIT](LICENSE). The pin colours and the way pins and lines are drawn come from [WoW AI](https://github.com/chelinho139/wow-ai) by chelinho139, also MIT, as is `tests/wowai_stub.lua`, WoW AI's stand-in for the game. [OpenMap](https://github.com/openmap-world/openmap) and PathLab are used through their public interfaces, and PathLab's flight lines are read from its data while the game runs; none of their code or data is included.
