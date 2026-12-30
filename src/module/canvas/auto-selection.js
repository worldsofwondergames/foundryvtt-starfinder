let lastView = null;

/**
 * Deselect the tokens Foundry selects for a player when a scene opens, if there
 * is more than one. A player whose assigned character has no token in the scene
 * starts with every token they own selected, and moving one then moves them all.
 * With none selected, the player picks which to move and still sees through all
 * of them.
 *
 * Tokens stay selected when the same scene is drawn again, and when a move to
 * another level names them, because the player chose those.
 */
export function releaseAutoSelection() {
    const view = `${canvas.scene?.id}.${canvas.level?.id}`;
    const isNewView = view !== lastView;
    lastView = view;

    if (!isNewView || game.user.isGM || canvas._viewOptions?.controlledTokens) return;
    if (canvas.tokens.controlled.length > 1) canvas.tokens.releaseAll();
}
