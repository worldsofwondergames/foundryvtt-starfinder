const SUM = /^[+-]?\d+(\.\d+)?(\s*[+-]\s*\d+(\.\d+)?)*$/;

/**
 * Adds up text such as "45-12+3".
 * @param {string} text
 * @returns {number|null} Null when the text is anything but numbers joined by + and -.
 */
export function parseSum(text) {
    const trimmed = text.trim();
    if (!SUM.test(trimmed)) return null;
    const terms = trimmed.replace(/\s/g, "").match(/[+-]?[\d.]+/g);
    return terms.reduce((total, term) => total + Number(term), 0);
}

/**
 * Fixes the NaN that Foundry makes from a number field holding text such as "45-12".
 * One NaN makes Foundry refuse the whole update, so unreadable text is dropped
 * and the field gets its old value back.
 * @param {Object<string, any>} data Flat form data, changed in place.
 * @param {Iterable<HTMLInputElement>} inputs The form's fields.
 * @returns {boolean} True when any text was dropped.
 */
export function fixNumberInputs(data, inputs) {
    let dropped = false;
    for (const input of inputs) {
        if (!Number.isNaN(data[input.name])) continue;
        const sum = parseSum(input.value);
        if (sum !== null) {
            data[input.name] = sum;
        } else {
            delete data[input.name];
            input.value = input.defaultValue;
            dropped = true;
        }
    }
    return dropped;
}
