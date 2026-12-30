import { asChatHtml } from "../utils/chat-content.js";

/**
 * The Power Point and Shield Point changes an update makes to a mech.
 *
 * @param {Actor} actor The mech, before the update.
 * @param {object} changed The update, expanded.
 * @returns {Array<{pool: string, from: number, to: number, max: number}>} One entry per pool that changes.
 */
export function mechPointChanges(actor, changed) {
    if (actor.type !== "mech") return [];

    return ["pp", "sp"].flatMap(pool => {
        const to = changed.system?.attributes?.[pool]?.value;
        const { value: from, max } = actor.system.attributes[pool];
        if (typeof to !== "number" || to === from) return [];
        return [{ pool: pool.toUpperCase(), from, to, max }];
    });
}

/**
 * Write a mech's point changes to the console, and whisper them to its owners
 * and the GMs when no other card reports them. An update whose own card gives
 * the numbers passes the option `mechPointsReported`.
 *
 * @param {Actor} actor The mech.
 * @param {object} options The update's options, holding the changes as `mechPointChanges`.
 * @param {string} userId The user who made the update.
 */
export async function logMechPointChanges(actor, options, userId) {
    const changes = options.mechPointChanges ?? [];
    if (!changes.length) return;

    const user = game.users.get(userId)?.name ?? userId;
    for (const { pool, from, to, max } of changes) {
        console.log(`Starfinder | ${actor.name}: ${pool} ${from} -> ${to} (max ${max}), by ${user}`);
    }

    if (options.mechPointsReported || userId !== game.user.id) return;
    const lines = changes.map(change => game.i18n.format("SFRPG.MechSheet.Actions.PointsChanged", { name: actor.name, user, ...change }));
    await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: asChatHtml(lines.join("<br>")),
        whisper: game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id)
    });
}
