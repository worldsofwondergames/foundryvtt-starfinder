import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMechTurnChanges } from "./mech-turn-changes.js";

const nominal = { value: "nominal" };

/** A mech's combatant that keeps the flags and points it is given. */
function mechCombatant({ pp = 5, sp = 17 } = {}) {
    const actorFlags = {};
    const flags = {};
    const items = [];
    const actor = {
        type: "mech",
        name: "Mech",
        items,
        system: {
            details: { tier: 7 },
            attributes: {
                pp: { value: pp, max: 8, regen: 3 },
                sp: { value: sp, max: 17 },
                hp: { value: 78, max: 78 },
                systems: { powerCore: nominal }
            }
        },
        getFlag: (scope, key) => actorFlags[key],
        testUserPermission: () => true,
        update: vi.fn(async changes => {
            for (const pool of ["pp", "sp"]) {
                const value = changes[`system.attributes.${pool}.value`];
                if (value !== undefined) actor.system.attributes[pool].value = value;
            }
        })
    };
    return { actor, getFlag: (scope, key) => flags[key], setFlag: async (scope, key, value) => { flags[key] = value; } };
}

const arriving = combatant => ({ newCombatant: combatant, oldCombatant: null, isNewTurn: true, direction: 1, newRound: 2, oldRound: 2 });
const departing = combatant => ({ newCombatant: null, oldCombatant: combatant, isNewTurn: true, direction: 1, newRound: 2, oldRound: 2 });

describe("applyMechTurnChanges", () => {
    beforeEach(() => {
        vi.stubGlobal("game", { i18n: { format: key => key }, users: [] });
        vi.stubGlobal("ChatMessage", { create: vi.fn(), getSpeaker: () => ({}) });
        vi.spyOn(console, "log").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("gives shields back when a mech at full is hit and its turn comes again", async () => {
        const combatant = mechCombatant({ sp: 17 });
        await applyMechTurnChanges(arriving(combatant));
        combatant.actor.system.attributes.sp.value = 4;
        await applyMechTurnChanges(arriving(combatant));
        expect(combatant.actor.system.attributes.sp.value).toBe(11);
    });

    it("gives shields back once a round", async () => {
        const combatant = mechCombatant({ sp: 0 });
        await applyMechTurnChanges(arriving(combatant));
        await applyMechTurnChanges(arriving(combatant));
        expect(combatant.actor.system.attributes.sp.value).toBe(7);
    });

    it("gives power back once a round", async () => {
        const combatant = mechCombatant({ pp: 0 });
        await applyMechTurnChanges(departing(combatant));
        await applyMechTurnChanges(departing(combatant));
        expect(combatant.actor.system.attributes.pp.value).toBe(3);
    });
});
