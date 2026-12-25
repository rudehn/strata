# Clear lines: a canvas that says what is true, and can be read

**Status:** approved by the owner on 2026-12-23, after clickable mockups; built on 2026-12-24.
It extends [layers](2026-12-22-layers-design.md) and changes [the agent chat](2026-12-23-agent-chat-design.md) in one point, and wins where they differ.

## Why

The owner asked why a gateway was joined to a whole group at the top, while inside the gateway one of its ports was joined to that same group.
The model was right: the port's cable goes to one device in the group, and everything else goes by Wi-Fi.
The picture did not say so.
A review by a first-time user then found the same kind of fault throughout: lines that vanish on opening a node, run behind cards they have nothing to do with, or all look alike, layers that open too small, and basic actions that are hard to find.

## Goals

1. Every line says what it stands for, at every depth.
2. What one layer shows agrees with the layer above it, or says why not.
3. A line never seems to join things it does not.
4. A layer can be read as it opens.
5. Kinds of connection can be told apart at a glance.
6. Everything common can be found without a right click or a key.

## General by rule

- Every rule here is worked out from five things alone: what is inside what, which connections there are, the types and names people typed, where cards are, and how much room there is.
- No rule, word or style looks for a particular type, name or subject.
- A model with no types, no names or no layers gets a sensible picture from the same rules.
- Each rule is tested on made-up models of different shapes: a software system with many types, an organization as a pure tree, a dense graph without layers, one node joined to 200 others, seven levels of nesting, and a model without any names or types. A home network is one more.

## Not now

- Dropping a card on another to put it inside, tidying a layer, and scrolling to pan. They change how things are handled rather than what is shown, and come next.
- Dragging the cards for what is outside, which would have to be saved in the model.
- Choosing a look for a whole type. A look is chosen for connections, one or many at once.
- Icons for types, and properties on cards.

## Approaches

For an end that is deeper than the card a line touches:

- **The outermost card, with the real end named on the line (chosen).** Cards stay where they are as connections are added, and one rule serves every layer and both ends.
- **A card for each real end.** The most exact, but a group of 50 becomes 50 cards.
- **A card for the real end when there is only one, else for the group.** It suits small groups, but a card changes into another when a second connection is added.

For a line with a card in its way:

- **Bend it a little, or else let it pass under the card with a gap on both sides (chosen).** Lines that are clear stay straight, and what cannot be cleared is still not mistaken for a connection. In a trial on random layers, a gentle bend cleared about a third of the blocked lines and hardly any around a busy hub, so a second rule is needed.
- **Bend it as far as it takes.** Curves become half circles, and around a hub nothing helps.
- **Lines in right angles, routed around everything.** Tidy in diagrams of a few dozen cards, but long and hard to follow where many lines meet at one card, and slow to work out for a large layer.
- **Move the cards.** They are where people put them.

## What a line says

- **One connection:** its name, or its type when it has no name. With neither, nothing.
- **An end that is deeper than its card** is named under that, in smaller text: "to Hue Bridge", "from proxy", or "proxy to web" when both are. An end without a name is left out.
- **Several connections drawn as one line** are counted by type, the most first: "wi-fi ×6, cable". A number stands only where there is more than one. After two types it says "and 4 others", so that the numbers add up. The types in the count are in order of their number, then by name. Those without a type count as "no type", and when none has a type it says "7 connections". An end that all of them share is named as for one.
- The deeper end is named on every line, also where many lines share it: the owner chose this over naming it only when pointed at.
- Where there is little room, the second row goes first, then a type that stands in for a name, and then the text is cut, each end on its own. Names get their places before types do. Where a line ends is left unsaid rather than put on a card, also where it is all there is to say.
- Pointing at the line, focusing it or selecting it shows all of it, with the type, and with where a deeper end is, such as "Rack / Switch / Port 1". A screen reader is told the same.
- Selecting a line lists what it stands for in the panel, as today.

## Lines that do not come along

- A connection of the open node itself to something outside it is not drawn inside it, as today: it belongs to the layer above.
- The canvas then says so in a quiet line at its top left: "3 connections of Tailscale itself are not shown here". Pressing it lists them in the panel, each of which can be gone to.
- Hidden types are not counted in it.

## Lines and cards

- A line that would pass under a card it does not touch bends around it, if a gentle bend is enough: at most a third of its length, and 240 px.
- Otherwise it passes under the card as today, but stops a little short of it on both sides, as a road does on a map where it goes under another. A line that belongs to a card touches it, and one that does not never does.
- A line always touches its own two cards: its first and last 8 px are drawn even where another card is within 8 px of them.
- Pointing at such a line, focusing it or selecting it shows it whole, in front of the cards.
- Lines between the same two cards stay side by side, far enough apart for their text.
- While a card is dragged, its own lines are straight and the rest stay. They settle when it is let go.
- The same layer always gives the same lines, also after a reload.

## Cards for what is outside

- One stands on the left when more of its connections lead into the layer than out of it, and otherwise on the right. Today a single connection the other way moves it across.
- When there are more than 12 on one side, the 11 with the most connections into the layer are shown, and one last card stands for the rest: "17 more".
  Ties go by name, and the open node itself is never among the rest.
- Its lines count what they stand for as any other does. Selecting it lists the connections in the panel, each of which can be gone to, and it cannot be opened.
- Several columns were tried in the mockups. Lines to the outer ones passed under the inner ones, and the gaps left only scraps of them.
- It has no grabbing hand under the pointer, as it cannot be moved.
- Cards of a column stand further apart where several lines fan out from them, so that with up to 6 lines between two cards a line of one hardly ever runs behind the next, and then with a gap.
  Where only a few lines fan out they stand as close as ever.

## Kinds of connection

- Every connection has a color and a pattern, which are saved with it and can be changed at any time.
- Both are automatic until someone chooses, and can be made automatic again. Color and pattern are chosen apart from each other.
- **Automatic** goes by type. When a model has more than one type of connection, the five most used each get a look, in this order: teal and solid, orange and dashed, violet and dotted, pink and dash-dot, amber and long-dashed. More than five are not told apart at a glance.
- Every other connection is gray, thin and solid.
- Types are ranked by their number in the whole model, hidden ones too, and then by name. The looks are thus the same in every browser, but can change when a type becomes more or less used than another. A chosen look never does.
- **To choose from:** the colors gray, teal, orange, violet, pink, amber, green and red, and the patterns solid, dashed, dotted, dash-dot and long-dashed. They are saved by name, so that each theme has its own shade. Blue is not among them, as it stays for what is selected.
- The panel has "Color" and "Pattern" for one connection, and for all the connections selected at once, which is one undo. Where they differ it says "Mixed".
- Too far out to read anything, below half size, a dotted line is drawn unbroken, as its dots would all but vanish.
- A line that stands for several connections has their look when they are all of one type and look the same, and otherwise is a gray double line.
- The "Connections" list shows each type's automatic look beside it, and so is the key to the picture.
- Colors have a contrast of at least 3 to 1 with the canvas in both themes.

### Saving it

- A connection gets two fields beside its name and type: `color` and `pattern`, each null for automatic. They are not among its properties, where they could clash with one a person made.
- They are changed with the operation that changes the name, so undo, copies, duplicating a model and the chat's proposals work as for any field.
- Two columns that can be empty are added to the table when the server starts, if they are missing, and not as a numbered migration.
  The server before this one refuses to start on a database with a migration it does not know, but does not mind columns it does not know. It also leaves them as they are when it saves, so going back a version loses nothing.
- A request without them is taken as automatic, so that a tab opened before the update can still save.

This takes dashes away as the sign of a proposed connection in the agent chat.
A proposed line gets a soft band along it and a plus sign instead.

## Opening a layer

- A layer is fitted to the room it really has. Today, one opened from a selected node leaves a third of the width empty for a panel that has closed.
- All of it is shown if that leaves names readable, at half size or more. If not, all that is inside it is shown. If that is too much as well, it opens at a readable size on the card nearest the middle. This is so on every screen.
- "Zoom to fit" always shows everything, with the same margins.

## In plain sight

- "7 inside" on a card is a button that opens it. Double-clicking works as before.
- The panel offers "Connect to..." and "Delete" for one node, and "Swap ends" and "Delete" for one connection. One from a node to itself has no ends to swap.
- A connection just made is selected, so that its name and type can be given at once.
- The "Connections" button has its name beside it where there is room.
- Its list is as tall as the window allows, and when it is longer the last row is cut through so that it is seen to go on.
- When types are hidden, the canvas says which at its top left, such as "wi-fi hidden" or "wi-fi, cable and 12 more hidden", with "Show all" beside it.
- Menus show the key for each thing that has one, and `?` lists them all.
- A new or copied node also keeps clear of lines, if there is such a place nearby. One put down by a double click goes where it was pointed at.
- Search takes "wifi" and "wi-fi" as the same, as it does any word written with or without a hyphen.

## Targets

- Opening, panning and dragging feel immediate in layers of up to about 200 cards.
- Larger models stay usable, but no time limit holds a release back. On 2026-12-24 the owner dropped the limits of 200 ms for 500 cards: such a layer opened in about 225 ms then, and real models are far smaller. Speed is looked at again when a real model feels slow.
- In a loose layer of 50 cards and 100 random connections, at most 30 in 100 lines pass under a card, as a mean over 20 layers. Loose means cards of 184 by 64 px on random places of a grid of 400 by 256 px, half of them empty. In a tidy tree none does.
- In a tighter layer more lines pass under cards, up to about 80 in 100 when the cards stand side by side with no place empty. There the gaps, not the bends, keep a line from being mistaken for a connection.
- Lines are worked out as they come into view, as their names are.

## The builder's calls

These were decided while writing, and the owner can change them.

- The owner asked for looks to be "edge metadata" that can be changed for each connection. Automatic looks by type stay as the starting point, so that nobody has to color a model by hand.
- The most used type is solid, so that a layer of mostly one type stays calm.
- Connections of the open node itself are counted and listed, not drawn, because a busy node would bring all its neighbors along.
- A line that cannot be bent clear passes under with a gap, rather than in front, where it would cover the card's text.
- Five looks, not more, so that each can have a pattern of its own.
