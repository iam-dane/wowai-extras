# WoW AI: Extras

A small add-on for World of Warcraft: Forever that shows [WoW AI](https://github.com/chelinho139/wow-ai)'s map routes and pins on [OpenMap](https://github.com/openmap-world/openmap)'s seamless world map. Neither add-on's files are changed.

- Routes and pins appear above OpenMap's map, across zone borders.
- They stay on the map in combat, when OpenMap switches to a map view of its own.
- Hover a pin for its label; click it to navigate there.
- `/aimap` and the navigator arrow work as before.
- When OpenMap is showing Blizzard's own map, WoW AI draws its routes itself.

WoW AI 0.6.1 and later draw on OpenMap's map too, but not in combat. This add-on takes over from it there, so routes stay visible in a fight and pins follow a zoom at once.

## With PathLab

If the PathLab add-on is installed too, it finds the way on foot to the route's current stop, in place of a straight line. WoW AI still decides the stops and their order.

- PathLab draws the way on the map and the minimap, by its own settings. In combat this add-on draws it on OpenMap's map.
- When the navigator moves on to the next stop, so does PathLab.
- You choose how the legs between the other stops are drawn:
  - `/aiopenmap pathlab full` (the default): along PathLab's ways too, for up to 10 legs after the current stop.
    - Dark solid line: a way on foot.
    - Dashes: a flight, along the path it flies. A leg is a flight when WoW AI marks both ends as flight points.
    - Grey dots, straight, with a slight pulse: PathLab is still to search this leg. It searches one leg at a time while the map is open, and not in combat.
    - Grey dots, no pulse: there is no way to show. PathLab found none on foot, the leg goes to another continent or isn't one of the next 10, or it is a flight PathLab doesn't have or between flight points it doesn't know your character has learned.
  - `/aiopenmap pathlab current`: straight dotted lines, in the colors of the stops.
- While PathLab is in use, the agent is told that a route only needs its real stops (one line, added to the game details WoW AI sends; `/wow-ai context` shows it). Without PathLab it isn't told, and marks as many points as before.
- If you set another destination in PathLab, or clear it there, it is left alone until you pick a WoW AI stop or get a new route.
- `/aiopenmap pathlab off` stops using PathLab for routes; `/aiopenmap pathlab on` starts again.

WoW AI's navigator arrow still points straight at the stop.

## Install

You need WoW AI and OpenMap installed and enabled.

1. Copy the `WoWAI_Extras` folder into `World of Warcraft\_forever_\Interface\AddOns`.
2. Fully quit and restart the game.

### Upgrading from `WoWAI_OpenMap`

This add-on used to be called `WoWAI_OpenMap`. With the game closed:

1. Delete the old `WoWAI_OpenMap` folder from `AddOns`, or both will load.
2. To keep your settings, go to `_forever_\WTF\Account\<your account>\SavedVariables` and rename `WoWAI_OpenMap.lua` to `WoWAI_Extras.lua`. Its contents stay the same.

`/aiopenmap` still has the same name.

To remove it, disable or delete the add-on. WoW AI then works as it did before.

## If routes don't show

Open the map, then type `/aiopenmap`. It says whether the add-on is on, what it last drew, and why it is off if it is. It turns itself off if:

- an update to either add-on changes something it needs
- drawing fails with an error (if that happens in combat, only drawing in combat is turned off)

## Not supported yet

- OpenMap's controller view
- Herb and ore spots from the optional `WoWAI_Nodes` add-on

## Development

`npm install`, then `npm test`. The tests run the add-on with WoW AI's real `Map.lua`, read from the default game folder; set `WOWAI_DIR` to a different `WoWAI` folder if yours is elsewhere. The PathLab tests use the real `Way.lua` (its public interface) from the `Pathlab` folder next to it, or from `PATHLAB_DIR`, and are skipped without it. OpenMap, the rest of PathLab and the game itself are simulated.

Tested with WoW AI 0.6.0 and 0.6.1. Written against OpenMap v0.8.19.2 (API version 7) and PathLab 3.4.2 (API version 3).

## License and credits

[MIT](LICENSE). The pin colours and the way pins and lines are drawn come from [WoW AI](https://github.com/chelinho139/wow-ai) by chelinho139, also MIT. [OpenMap](https://github.com/openmap-world/openmap) and PathLab are used through their public interfaces, and PathLab's flight lines are read from its data while the game runs; none of their code or data is included.
