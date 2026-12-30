/**
 * The combat event data an update carried, with its combat and combatants as
 * documents again.
 *
 * The event data travels with the update in its options, and a client that did
 * not make the update receives it as plain data. Each combatant arrives as its
 * source object, with no actor or flags to read, so this looks it up again in the
 * combat that was updated.
 *
 * @param {object} eventData The event data from the update's options.
 * @param {Combat} combat The combat that was updated.
 * @returns {object} The same event data, with combat, oldCombatant and newCombatant as documents.
 */
export function resolveEventData(eventData, combat) {
    const combatant = data => (data ? combat.combatants.get(data._id ?? data.id) ?? null : null);

    return {
        ...eventData,
        combat,
        oldCombatant: combatant(eventData.oldCombatant),
        newCombatant: combatant(eventData.newCombatant)
    };
}

/**
 * The event data for a change of turn that arrived without any, such as a module
 * setting the turn directly. Built from the state Foundry recorded before and
 * after the update.
 *
 * @param {Combat} combat The combat, after the update.
 * @param {object} options The update's options.
 * @returns {object|null} The event data, or null when the turn did not change.
 */
export function impliedEventData(combat, options) {
    const { previous, current } = combat;
    if (options.eventData || options.turnEvents === false) return null;
    // Starting a combat has its own steps.
    if (!combat.started || !previous?.round) return null;

    const phase = combat.getCurrentPhase();
    if (!phase.iterateTurns) return null;

    const isNewRound = current.round !== previous.round;
    if (!isNewRound && current.combatantId === previous.combatantId) return null;

    const phaseIndex = combat.flags.sfrpg.phase;
    return {
        combat,
        isNewRound,
        isNewPhase: false,
        isNewTurn: true,
        oldTurn: previous.turn,
        newTurn: current.turn,
        oldRound: previous.round,
        newRound: current.round,
        oldPhase: phase,
        newPhase: phase,
        oldPhaseIndex: phaseIndex,
        newPhaseIndex: phaseIndex,
        oldCombatant: combat.combatants.get(previous.combatantId) ?? null,
        newCombatant: combat.combatants.get(current.combatantId) ?? null,
        direction: current.round - previous.round || current.turn - previous.turn
    };
}
