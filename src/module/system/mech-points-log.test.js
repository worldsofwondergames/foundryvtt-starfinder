import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logMechPointChanges, mechPointChanges } from "./mech-points-log.js";

const mech = {
    type: "mech",
    name: "Litestriker",
    system: { attributes: { pp: { value: 5, max: 8 }, sp: { value: 17, max: 17 } } },
    testUserPermission: user => user.id === "owner"
};
const update = attributes => ({ system: { attributes } });

describe("mechPointChanges", () => {
    it("lists each pool that changes", () => {
        expect(mechPointChanges(mech, update({ pp: { value: 3 }, sp: { value: 4 } }))).toEqual([
            { pool: "PP", from: 5, to: 3, max: 8 },
            { pool: "SP", from: 17, to: 4, max: 17 }
        ]);
    });

    it("leaves out a pool sent with the value it has", () => {
        expect(mechPointChanges(mech, update({ pp: { value: 5 } }))).toEqual([]);
    });

    it("ignores actors that are not mechs", () => {
        expect(mechPointChanges({ ...mech, type: "character" }, update({ sp: { value: 4 } }))).toEqual([]);
    });
});

describe("logMechPointChanges", () => {
    const changes = [{ pool: "PP", from: 5, to: 3, max: 8 }];
    let create;

    beforeEach(() => {
        create = vi.fn();
        const users = [{ id: "gm", isGM: true }, { id: "owner", name: "Zion" }, { id: "other" }];
        users.get = id => users.find(user => user.id === id);
        vi.stubGlobal("game", { user: { id: "owner" }, users, i18n: { format: (key, data) => JSON.stringify(data) } });
        vi.stubGlobal("ChatMessage", { create, getSpeaker: () => ({}) });
        vi.spyOn(console, "log").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("whispers a change to the GMs and the mech's owners", async () => {
        await logMechPointChanges(mech, { mechPointChanges: changes }, "owner");
        expect(create).toHaveBeenCalledOnce();
        expect(create.mock.calls[0][0].whisper).toEqual(["gm", "owner"]);
    });

    it("only writes to the console when another card reports the change", async () => {
        await logMechPointChanges(mech, { mechPointChanges: changes, mechPointsReported: true }, "owner");
        expect(console.log).toHaveBeenCalledOnce();
        expect(create).not.toHaveBeenCalled();
    });

    it("leaves the whisper to the user who made the change", async () => {
        await logMechPointChanges(mech, { mechPointChanges: changes }, "gm");
        expect(console.log).toHaveBeenCalledOnce();
        expect(create).not.toHaveBeenCalled();
    });
});
