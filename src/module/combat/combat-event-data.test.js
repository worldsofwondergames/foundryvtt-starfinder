import { describe, expect, it } from "vitest";
import { impliedEventData, resolveEventData } from "./combat-event-data.js";

/** A combat holding the given combatants, looked up by id as Foundry's collection does. */
function combatOf(...combatants) {
    return { combatants: new Map(combatants.map(c => [c.id, c])) };
}

describe("resolveEventData", () => {
    const first = { id: "first", actor: { name: "Mech One" } };
    const last = { id: "last", actor: { name: "Mech Two" } };
    const combat = combatOf(first, last);

    it("finds the combatants that a player's update sent as plain data", () => {
        const sent = { oldCombatant: { _id: "last", name: "Mech Two" }, newCombatant: { _id: "first" } };

        const resolved = resolveEventData(sent, combat);

        expect(resolved.oldCombatant).toBe(last);
        expect(resolved.newCombatant).toBe(first);
    });

    it("finds the combatants when the update kept them as documents", () => {
        const resolved = resolveEventData({ oldCombatant: last, newCombatant: first }, combat);

        expect(resolved.oldCombatant).toBe(last);
        expect(resolved.newCombatant).toBe(first);
    });

    it("leaves out a combatant when the phase has no turns", () => {
        const resolved = resolveEventData({ oldCombatant: { _id: "last" }, newCombatant: null }, combat);

        expect(resolved.oldCombatant).toBe(last);
        expect(resolved.newCombatant).toBeNull();
    });

    it("points at the combat that was updated and keeps the rest of the event", () => {
        const sent = { combat: { _id: "plain" }, direction: 1, isNewTurn: true, oldRound: 3 };

        const resolved = resolveEventData(sent, combat);

        expect(resolved.combat).toBe(combat);
        expect(resolved).toMatchObject({ direction: 1, isNewTurn: true, oldRound: 3 });
    });
});

describe("impliedEventData", () => {
    const mechs = [{ id: "a", actor: {} }, { id: "b", actor: {} }];

    /** A started combat that has just gone from one state to another. */
    function changed(previous, current, { iterateTurns = true } = {}) {
        return {
            ...combatOf(...mechs),
            started: true,
            previous,
            current,
            flags: { sfrpg: { phase: 0 } },
            getCurrentPhase: () => ({ iterateTurns })
        };
    }
    const first = { round: 2, turn: 0, combatantId: "a" };
    const second = { round: 2, turn: 1, combatantId: "b" };

    it("gives the old and new combatants when a turn was set directly", () => {
        const data = impliedEventData(changed(first, second), {});
        expect(data).toMatchObject({ isNewTurn: true, isNewRound: false, oldRound: 2, newRound: 2, direction: 1 });
        expect(data.oldCombatant).toBe(mechs[0]);
        expect(data.newCombatant).toBe(mechs[1]);
    });

    it("goes backward when the turn does", () => {
        expect(impliedEventData(changed(second, first), {}).direction).toBe(-1);
    });

    it("goes forward into a new round though the turn number falls", () => {
        const data = impliedEventData(changed(second, { ...first, round: 3 }), {});
        expect(data).toMatchObject({ isNewRound: true, direction: 1, oldRound: 2, newRound: 3 });
    });

    it("is null when the turn number moves with the same combatant", () => {
        expect(impliedEventData(changed(first, { ...first, turn: 1 }), {})).toBeNull();
    });

    it("is null when the combat has only just started", () => {
        expect(impliedEventData(changed({ round: 0, turn: null, combatantId: null }, first), {})).toBeNull();
    });

    it("is null when the update sent its own event data", () => {
        expect(impliedEventData(changed(first, second), { eventData: {} })).toBeNull();
    });

    it("is null when the update asked for no turn events", () => {
        expect(impliedEventData(changed(first, second), { turnEvents: false })).toBeNull();
    });

    it("is null in a phase without turns", () => {
        expect(impliedEventData(changed(first, second, { iterateTurns: false }), {})).toBeNull();
    });
});
