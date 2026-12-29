/** A scene with this many squares on its long side, or fewer, shows ruler labels at Foundry's own size. */
const BASE_SQUARES = 12;

/** The most a ruler label is enlarged, so it doesn't cover the map when a player zooms in on a very large scene. */
const MAX_SCALE = 6;

/**
 * Get how much to enlarge the distance labels of rulers on a scene.
 *
 * @param {number} columns The width of the scene in grid spaces.
 * @param {number} rows The height of the scene in grid spaces.
 * @returns {number} A multiplier from 1 to MAX_SCALE.
 */
export function getRulerLabelScale(columns, rows) {
    const scale = Math.max(columns, rows) / BASE_SQUARES;
    return Math.min(Math.max(scale, 1), MAX_SCALE);
}

/** Set the label size for the scene being viewed. The style in canvas.less reads this property. */
export function applyRulerLabelScale() {
    const { sceneWidth, sceneHeight, size } = canvas.dimensions;
    const scale = getRulerLabelScale(sceneWidth / size, sceneHeight / size);
    document.documentElement.style.setProperty("--sfrpg-ruler-label-scale", scale);
}
