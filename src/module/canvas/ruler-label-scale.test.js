import { describe, expect, it } from "vitest";
import { getRulerLabelScale } from "./ruler-label-scale.js";

describe("getRulerLabelScale", () => {
    it("keeps Foundry's size on a small scene", () => {
        expect(getRulerLabelScale(6, 8)).toBe(1);
    });

    it("grows with the long side of the scene, whichever side that is", () => {
        expect(getRulerLabelScale(36, 10)).toBe(3);
        expect(getRulerLabelScale(10, 36)).toBe(3);
    });

    it("stops growing on a very large scene", () => {
        expect(getRulerLabelScale(120, 48)).toBe(6);
    });
});
