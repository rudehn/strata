# Clear lines: a canvas that says what is true, and can be read

**Status:** draft, waiting for the owner's approval.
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
- Choosing a type's color, and dragging the cards for what is outside. Both would have to be saved in the model.
- Icons for types, and properties on cards.

## Approaches

For an end that is deeper than the card a line touches:

- **The outermost card, with the real end named on the line (chosen).** Cards stay where they are as connections are added, and one rule serves every layer and both ends.
- **A card for each real end.** The most exact, but a group of 50 becomes 50 cards.
- **A card for the real end when there is only one, else for the group.** It suits small groups, but a card changes into another when a second connection is added.

For a line with a card in its way:

- **Bend the line around it (chosen).** It keeps the look of the canvas, and lines that are clear stay straight.
- **Lines in right angles, routed around everything.** Tidy in diagrams of a few dozen cards, but long and hard to follow where many lines meet at one card, and slow to work out for a large layer.
- **Move the cards.** They are where people put them.

## What a line says

- **One connection:** its name, or its type when it has no name. With neither, nothing.
- **An end that is deeper than its card** is named under that, in smaller text: "to Hue Bridge", "from proxy", or "proxy to web" when both are.
- **Several connections drawn as one line** are counted by type, the most first: "6 wi-fi, 1 cable". From the third type on it says "and 4 more". Those without a type count as "no type", and when none has a type it says "7 connections".
- Where there is little room, the second line goes first, and then the text is cut, as today. Pointing at the line, focusing it or selecting it shows all of it.
- What a screen reader is told says the same.
- Selecting a line lists what it stands for in the panel, as today.

## Lines that do not come along

- A connection of the open node itself to something outside it is not drawn inside it, as today: it belongs to the layer above.
- The canvas then says so in a quiet line at its top left: "3 connections of Tailscale itself are not shown here". Pressing it shows them in the panel, each of which can be gone to.
- Hidden types are not counted in it.

## Lines and cards

- A line that would run behind a card it does not touch bends around it, to the side that needs the least bend.
- Where no moderate bend is clear, the line runs in front of the card, thin and light, so that it is seen to pass and not to end there. The card's text stays readable.
- Lines between the same two cards stay side by side.
- While a card is dragged, only its own lines follow. The rest settle when it is let go.
- The same layer always gives the same lines.

## Cards for what is outside

- One stands on the left when more of its connections lead into the layer than out of it, and otherwise on the right. Today a single connection the other way moves it across.
- While the page is open, one that has been shown keeps its side.
- It has no grabbing hand under the pointer, as it cannot be moved.

## Kinds of connection

- When a model has more than one type of connection, each of the most used ones gets a color and a pattern: solid, dashed or dotted. The pattern is there for those who cannot tell the colors apart.
- There are seven such looks. Beyond that, and without a type, a line is plain gray, as is one that stands for several types.
- A type's look follows from its text, so that it is the same in every browser. It changes only when a more used type claims the same one.
- Blue stays for what is selected.
- The "Connections" list shows each type's look beside it, and so is the key to the picture.
- Colors have a contrast of at least 3 to 1 with the canvas in both themes.

This takes dashes away as the sign of a proposed connection in the agent chat.
A proposed line gets a soft band along it and a plus sign instead.

## Opening a layer

- A layer is fitted to the room it really has. Today, one opened from a selected node leaves a third of the width empty for a panel that has closed.
- On a phone it opens with the middle of what is inside in view, rather than its top left corner.
- "Zoom to fit" uses the same margins as opening does.

## In plain sight

- "7 inside" on a card is a button that opens it. Double-clicking works as before.
- The panel offers "Connect to..." and "Delete" for one node, and "Swap ends" and "Delete" for one connection.
- A connection just made is selected, so that its name and type can be given at once.
- The "Connections" button has its name beside it where there is room.
- Its list is as tall as the window allows, and when it is longer the last row is cut through so that it is seen to go on.
- When types are hidden, the canvas says which at its top left, such as "wi-fi hidden", with "Show all" beside it.
- Menus show the key for each thing that has one, and `?` lists them all.
- A new or copied node also keeps clear of lines.
- Search takes "wifi" and "wi-fi" as the same, as it does any word written with or without a hyphen.

## Targets

- The targets of layers hold: 500 cards in under 200 ms, smooth panning, and a drag that keeps up, in a model of 10,000 nodes and 20,000 edges.
- No line of a layer with up to 50 cards runs behind a card it does not touch.

## The builder's calls

These were decided while writing, and the owner can change them.

- Types get their looks by themselves and they cannot be chosen yet, because that would change the database.
- Connections of the open node itself are counted and listed, not drawn, because a busy node would bring all its neighbors along.
- A line in front of a card is the last resort, rather than moving cards.
