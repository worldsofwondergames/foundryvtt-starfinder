import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { fixNumberInputs, parseSum } from "./number-input.js";

const HP = "system.attributes.hp.value";

/** A form with one number field that held 45 when the sheet was drawn. */
function hpInput(text) {
    const { document } = new JSDOM(`<form><input name="${HP}" type="text" value="45" data-dtype="Number"></form>`).window;
    const input = document.querySelector("input");
    input.value = text;
    return input;
}

describe("parseSum", () => {
    it("adds and subtracts left to right", () => {
        expect(parseSum("45 - 12+3")).toBe(36);
    });

    it("keeps a leading minus sign", () => {
        expect(parseSum("-5+2")).toBe(-3);
    });

    it("reads decimals", () => {
        expect(parseSum("1.5+2")).toBe(3.5);
    });

    it.each(["abc", "45-", "45--12", "4 5", "45*2", ""])("returns null for %j", text => {
        expect(parseSum(text)).toBeNull();
    });
});

describe("fixNumberInputs", () => {
    it("replaces NaN with the sum typed in the field", () => {
        const data = { [HP]: NaN };
        expect(fixNumberInputs(data, [hpInput("45-12")])).toBe(false);
        expect(data).toEqual({ [HP]: 33 });
    });

    it("drops unreadable text and puts the old value back in the field", () => {
        const data = { [HP]: NaN, "system.details.race": "Human" };
        const input = hpInput("lots");
        expect(fixNumberInputs(data, [input])).toBe(true);
        expect(data).toEqual({ "system.details.race": "Human" });
        expect(input.value).toBe("45");
    });

    it("leaves a value that is already a number alone", () => {
        const data = { [HP]: -5 };
        expect(fixNumberInputs(data, [hpInput("-5")])).toBe(false);
        expect(data).toEqual({ [HP]: -5 });
    });
});
