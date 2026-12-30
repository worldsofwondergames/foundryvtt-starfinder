import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("releaseAutoSelection", () => {
    let releaseAutoSelection;

    beforeEach(async () => {
        // The module remembers the last scene, so each test loads it fresh.
        vi.resetModules();
        ({ releaseAutoSelection } = await import("./auto-selection.js"));
    });
    afterEach(() => vi.unstubAllGlobals());

    /** Open a scene with some tokens selected, and return how many still are. */
    function open({ scene = "a", level = "ground", selected = 2, isGM = false, viewOptions = {} } = {}) {
        const tokens = { controlled: Array(selected).fill({}), releaseAll() { this.controlled = []; } };
        vi.stubGlobal("game", { user: { isGM } });
        vi.stubGlobal("canvas", { scene: { id: scene }, level: { id: level }, tokens, _viewOptions: viewOptions });
        releaseAutoSelection();
        return tokens.controlled.length;
    }

    it("deselects a player's tokens when a scene opens with several selected", () => {
        expect(open()).toBe(0);
    });

    it("keeps a single selected token", () => {
        expect(open({ selected: 1 })).toBe(1);
    });

    it("keeps a GM's selection", () => {
        expect(open({ isGM: true })).toBe(2);
    });

    it("keeps the player's selection when the same scene is drawn again", () => {
        open();
        expect(open()).toBe(2);
    });

    it("deselects again on another scene, another level, and coming back", () => {
        open();
        expect(open({ scene: "b" })).toBe(0);
        expect(open({ scene: "b", level: "roof" })).toBe(0);
        expect(open()).toBe(0);
    });

    it("keeps tokens named by a move to another level", () => {
        expect(open({ viewOptions: { controlledTokens: ["x", "y"] } })).toBe(2);
    });
});
