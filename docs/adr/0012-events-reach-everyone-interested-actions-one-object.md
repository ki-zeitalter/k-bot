# 0012. Object Events Reach Everyone Interested, Object Actions Address One Object

The objects of a Mission have to affect each other without the game knowing doors, sirens or alarms. An Object Event says that something has happened and addresses nobody. An Object Action asks one particular object to do something. We keep the two apart so that authors can add a siren without touching the camera, and so that the player, Object Code and later an AI can all operate an object in the same way.

- **Object Code names the events it wants and checks the sender itself.** It receives every event with such a name, including those of its own object, and compares the sender with a Property such as `opener` or looks at the sender's tags. There are no separate links between objects.
- **Predefined event names belong to the game.** Only the game can send them, so nobody can fake "android noticed". All other names are free text and are not declared anywhere. An event always carries the id of its real sender.
- **Events and actions are handled in the next Simulation Step**, in the order they were sent. Several receivers of one event take their turn in the order they have in the Mission. A caller therefore learns the outcome from an event, "action performed" or "action refused" with a reason, and never directly.
- **Conditions have no system of their own.** Each action has a switch "available", which the Object Code of its object can change and the game checks for every caller. All other conditions are Object Code, which can also refuse an action with a reason.
- **Object Code may call any action of any object it knows.** All code in a Mission comes from its author, so permissions between objects would protect nobody. Only the player is limited, to actions marked for the player and within reach.

## Considered Options

- **Links set in the Mission Editor**, as in the Source engine, from an event of one object to an action of another: simple wiring without code, but a second system beside Properties that refer to objects, and conditions would have to move onto the links.
- **Only events, without actions**: one concept less, but an AI or a control desk could not ask a particular door to open.
- **Handling everything at once, within the same step**: chains finish immediately and calls could return a result, but objects that trigger each other would need a depth limit, which also cuts off long chains that are intended.
- **Declaring own event names in the Object Definition**: finds typos, but is more work for authors.

## Consequences

- Each link in a chain takes 1/60 of a second.
- Objects may trigger each other forever without freezing the game. Only their number is limited: beyond 100 events and action calls from one object in one step, the rest is dropped and logged. The 100 is a starting value.
- A misspelt event name fails silently. The Mission Editor has to suggest names already used in the Mission, and its event log has to show events that nobody listened to.
- "Action performed" does not mean that a movement has finished. A door that others wait for sends its own event, such as "opened".
