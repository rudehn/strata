# Descriptions on cards

Status: Nate asked for it on 2026-12-26 ("build all of them"), after a sketch of cards that carry a sentence or two.

## Why

A card shows a name and a type, so what a node is for can only be read in the panel, one node at a time.
A picture that explains something, such as an architecture diagram, needs the words on the cards.

## What changes

- A card shows its description below its name and type when it has one and the card is tall enough for at least one whole line of it.
  It shows as many whole lines as fit and ends in an ellipsis when there is more. Plain text, line breaks read as spaces.
- The height is the node's own, which models already hold. Every card made so far is 64 high, so no existing model looks different.
- The panel gets a switch "Description on the card" for one node or several selected ones.
  On makes the card 232 wide and as tall as its description needs, 5 lines at most, and at least one line; off gives it the default size.
  It is one change and one undo. A card keeps its top left corner. It is off where there is no description.
- An edit of the description does not resize the card.
- Outside cards, proposed cards and "N more" stay as they are, except that a proposed card draws its description by the same rule.
- Zoomed out to where names are hard to read, the description is not drawn.

## Not included

Dragging a card's edge to resize it, and formatting in descriptions.
