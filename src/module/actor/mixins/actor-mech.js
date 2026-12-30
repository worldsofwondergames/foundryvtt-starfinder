import { SFRPG } from "../../config.js";
import { actionAttackBonus, actionSaveBonus, saveBonusActive, saveBonusTurn } from "../../rules/mech-attack-bonus.js";
import { actionDamageOverride } from "../../rules/mech-damage-level.js";
import { promoteDiceLinkToBonus, promoteDiceLinkToSaveBonus } from "../../system/mech-bonus-link.js";
import { promoteDiceLinkToReplenish } from "../../system/mech-replenish-link.js";
import { promoteDiceLinkToHeal } from "../../system/mech-heal-link.js";
import { actionHeal, healDice, healFormula } from "../../rules/mech-heal.js";
import { pilotingRanksActive, pilotingRanksTurn } from "../../rules/mech-piloting-ranks.js";
import { replenishFormula } from "../../rules/mech-replenish.js";
import { effectiveSystems, overcomeActions } from "../../rules/mech-system-effects.js";
import { systemResetUpdate } from "../../rules/mech-system-failure.js";
import { auxiliarySystemUsable, mechOperators, postAuxiliaryCheck, postChanceCard } from "../../system/mech-failure-link.js";
import { aeonPowerPoints, aeonSlots, coreTemplateKind, salvageFastHealing, salvageRounds, usedThisRound } from "../../rules/mech-core-templates.js";
import { clearSystemFlag } from "../../utils/flags.js";
import { startUpkeep } from "../../system/mech-upkeep.js";
import { thrownRangeInUse } from "../../rules/mech-thrown.js";
import { thrownHouseFeet } from "../../system/house-rules.js";
import { HURL_DAMAGE_LEVELS, HURL_RANGE, hurlSizeOptions, hurlStillActive, hurlWeaponSystem, isActorsTurn } from "../../rules/mech-hurl.js";
import { actionUsesEnergyType } from "../../rules/weapon-core.js";
import { energyTypesFor, energyTypesLabel } from "../../system/weapon-core.js";

export const ActorMechMixin = (superclass) => class extends superclass {
    /**
     * Spend Power Points to shrug off one component's system failure.
     *
     * The override holds until the start of the mech's next turn. Because
     * regeneration is worked out at the end of a turn, an override bought at the
     * start of that turn is still standing when the power core's rate is read -
     * which is the point of buying it.
     *
     * @param {string} component The component to overcome.
     * @returns {Promise<boolean>} True when the Power Points were spent.
     */
    async useOvercomeAction(component) {
        const held = this.getFlag("sfrpg", "systemOverrides") ?? {};
        const statuses = effectiveSystems(this.system.attributes.systems, held);
        const action = overcomeActions(statuses, held).find(entry => entry.component === component);
        if (!action) return false;

        const currentPP = this.system.attributes.pp.value || 0;
        if (currentPP < action.ppCost) {
            ui.notifications.warn(game.i18n.localize("SFRPG.MechSheet.Actions.InsufficientPP"));
            return false;
        }

        const overrides = { ...held, [component]: action.override };
        await this.update({
            "system.attributes.pp.value": currentPP - action.ppCost,
            "flags.sfrpg.systemOverrides": overrides
        });

        return true;
    }

    /**
     * Perform one of the mech's actions: spend its Power Points, arm any damage
     * level override it declares, and post its chat card.
     *
     * Power Point and Special actions are addressed by their index in
     * SFRPG.mechPPActions / SFRPG.mechSpecialActions. Gear actions come from the
     * `actions` array on one of the mech's own components, so they need the item
     * and the index within that item.
     *
     * @param {string} category "pp", "special" or "gear"
     * @param {number} index Index into the matching action table; ignored for gear
     * @param {Object} [options]
     * @param {string} [options.itemId] Component holding the action, for "gear"
     * @param {number} [options.itemActionIndex] Index into that component's actions, for "gear"
     * @returns {Promise<ChatMessage|null>} The action's chat card, or null if the
     *                                      action could not be performed
     */
    async useMechAction(category, index, { itemId = null, itemActionIndex = null } = {}) {
        let name, description, ppCost, actionType, gearName, armsOverride, armsAttackBonus, armsSaveBonus, restoresShields, energyTypes, heal, armsPilotingRanks;
        // Set for gear actions so the override they arm is spent by the weapon it
        // is printed on and not by whatever the mech fires next.
        let overrideItemId = null;
        let img = this.img;

        if (category === "pp") {
            const action = SFRPG.mechPPActions[index];
            if (!action) return null;
            name = game.i18n.localize(action.name);
            ppCost = action.ppCost;
            armsOverride = action.armsOverride;
            armsAttackBonus = actionAttackBonus(action);
            armsSaveBonus = actionSaveBonus(action);
            restoresShields = action.restoresShields;

            // An action whose dice depend on the mech writes them into its own
            // sentence, so the card reads as this mech's version of the ability.
            description = restoresShields
                ? game.i18n.format(action.description, {
                    formula: replenishFormula(this.system.details.tier, restoresShields)
                })
                : game.i18n.localize(action.description);
        } else if (category === "special") {
            const action = SFRPG.mechSpecialActions[index];
            if (!action) return null;
            name = game.i18n.localize(action.name);
            description = game.i18n.localize(action.description);
            actionType = action.actionType;

            if (action.grantsHurl) {
                const granted = await this._grantHurlAttack();
                if (!granted) return null;
                description = `${description} ${game.i18n.format(`SFRPG.MechSheet.Hurl.Thrown.${granted.damageLevel}`, { size: granted.sizeLabel, range: thrownRangeInUse(HURL_RANGE, thrownHouseFeet()) })}`;
            }
        } else if (category === "gear") {
            const item = this.items.get(itemId);
            if (!item) return null;
            const action = item.system.actions?.[itemActionIndex];
            if (!action) return null;

            // A system stopped by the failure roll, or by a check it failed
            // earlier this turn, does nothing at all - so it takes no payment.
            if (item.type === "mechAuxiliary" && !auxiliarySystemUsable(item)) {
                ui.notifications.warn(game.i18n.format("SFRPG.MechSheet.SystemFailure.SystemStopped", {
                    name: item.name
                }));
                return null;
            }
            // Energize Weapon charges the weapon with one of Weapon Core's energy
            // types, so a Weapon Core with none chosen asks for them first.
            if (item.type === "mechAuxiliary" && item.system.choosesEnergyTypes && actionUsesEnergyType(action)) {
                energyTypes = await energyTypesFor(item);
                if (!energyTypes) return null;
            }
            name = `${action.name} (${item.name})`;
            description = action.description;
            ppCost = action.ppCost;
            actionType = action.actionType;
            gearName = item.name;
            img = item.img;
            armsOverride = actionDamageOverride(action);
            armsAttackBonus = actionAttackBonus(action);
            heal = actionHeal(action);
            armsPilotingRanks = action.armsPilotingRanks === true;
            if (armsOverride) overrideItemId = item.id;
        } else {
            return null;
        }

        const actionTypeLabels = Object.fromEntries(
            Object.entries(SFRPG.mechActionTypes).map(([key, label]) => [key, game.i18n.localize(label)])
        );

        // Accurate Strikes already running would be paid for twice and change nothing.
        if (armsPilotingRanks) {
            const active = this.activePilotingRanks();
            if (active) {
                ui.notifications.warn(game.i18n.format("SFRPG.MechSheet.PilotingRanksOverride.AlreadyArmed", { source: active.source }));
                return null;
            }
        }

        // Deduct PP if this action has a cost
        if (ppCost !== null && ppCost !== undefined && ppCost > 0) {
            const currentPP = this.system.attributes.pp.value || 0;
            if (currentPP < ppCost) {
                ui.notifications.warn(game.i18n.localize("SFRPG.MechSheet.Actions.InsufficientPP"));
                return null;
            }
            await this.update({ "system.attributes.pp.value": currentPP - ppCost }, { mechPointsReported: true });
        }

        // A failing auxiliary component may stop the system from doing anything.
        // The check comes after the Power Points are deducted, because they are
        // spent whether or not the system works.
        if (category === "gear") {
            const item = this.items.get(itemId);
            if (item?.type === "mechAuxiliary") {
                const statuses = effectiveSystems(
                    this.system.attributes.systems,
                    this.getFlag("sfrpg", "systemOverrides") ?? {}
                );
                await postAuxiliaryCheck(this, item, statuses.auxSystem);
                // A system such as the Holodouble Projector stays on, and costs PP each turn.
                await startUpkeep(item);
            }
        }

        // Actions like Devastating Hit are declared before damage is rolled, so they arm an
        // override that the next mech damage roll consumes.
        if (armsOverride) {
            await this.setFlag("sfrpg", "damageLevelOverride", {
                ...armsOverride,
                source: name,
                ppSpent: ppCost || 0,
                itemId: overrideItemId
            });
        }

        // Accurate Strikes lasts 1 round in combat, so it records where in the
        // combat it was used. Outside combat the next attack spends it.
        if (armsPilotingRanks) {
            const combat = game.combats.find(c => c.started && c.combatants.some(combatant => combatant.actor?.uuid === this.uuid));
            await this.setFlag("sfrpg", "pilotingRanksOverride", {
                source: name,
                ppSpent: ppCost || 0,
                turn: pilotingRanksTurn(combat ?? null)
            });
        }

        // Aim's die is not rolled here. Its description already reads "roll 1d4",
        // and enriching the description turns that into a dice link, so the card
        // hands the player the roll rather than making it for them. Clicking the
        // link rolls the die and arms the bonus - see onMechAttackBonusClick.
        let descriptionHTML = null;
        if (armsAttackBonus) {
            const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(description);
            const wrapper = document.createElement("div");
            wrapper.innerHTML = enriched;

            const promoted = promoteDiceLinkToBonus(wrapper, armsAttackBonus.formula, {
                source: name,
                ppSpent: ppCost || 0,
                itemId: category === "gear" ? itemId : null,
                tooltip: game.i18n.format("SFRPG.MechSheet.AttackBonusOverride.LinkTooltip", {
                    formula: armsAttackBonus.formula
                })
            });

            if (promoted) descriptionHTML = wrapper.innerHTML;
        }

        // Resist's die works the same way, for the mech's next saving throw - see
        // onMechSaveBonusClick.
        if (armsSaveBonus) {
            const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(description);
            const wrapper = document.createElement("div");
            wrapper.innerHTML = enriched;

            const promoted = promoteDiceLinkToSaveBonus(wrapper, armsSaveBonus.formula, {
                source: name,
                ppSpent: ppCost || 0,
                tooltip: game.i18n.format("SFRPG.MechSheet.SaveBonusOverride.LinkTooltip", {
                    formula: armsSaveBonus.formula
                })
            });

            if (promoted) descriptionHTML = wrapper.innerHTML;
        }

        // Replenish's dice are not rolled here either. The card hands the player
        // the roll, and clicking it restores the shields - see onMechReplenishClick.
        if (restoresShields) {
            const formula = replenishFormula(this.system.details.tier, restoresShields);
            const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(description);
            const wrapper = document.createElement("div");
            wrapper.innerHTML = enriched;

            const promoted = promoteDiceLinkToReplenish(wrapper, formula, {
                source: name,
                tooltip: game.i18n.format("SFRPG.MechSheet.Replenish.LinkTooltip", { formula })
            });

            if (promoted) descriptionHTML = wrapper.innerHTML;
        }

        // A heal's dice are rolled from the card too. The text reads "1d6 x the
        // mech's tier", so the link keeps "1d6" and rolls the whole formula -
        // see onMechHealClick.
        if (heal) {
            const formula = healFormula(heal.formula, this.system.details.tier);
            const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(description);
            const wrapper = document.createElement("div");
            wrapper.innerHTML = enriched;

            const promoted = promoteDiceLinkToHeal(wrapper, healDice(formula), {
                formula,
                target: heal.target,
                range: heal.range,
                source: name
            }, game.i18n.format("SFRPG.MechSheet.Heal.LinkTooltip", {
                formula,
                target: game.i18n.localize(heal.target === "target" ? "SFRPG.MechSheet.Heal.TargetTargeted" : "SFRPG.MechSheet.Heal.TargetSelf")
            }));

            if (promoted) descriptionHTML = wrapper.innerHTML;
        }

        const ppSpent = (ppCost !== null && ppCost !== undefined && ppCost > 0)
            ? game.i18n.format("SFRPG.MechSheet.Actions.PPSpent", { amount: ppCost, current: this.system.attributes.pp.value, max: this.system.attributes.pp.max })
            : null;

        const templateData = {
            actor: this,
            name: name,
            img: img,
            description: description,
            descriptionHTML: descriptionHTML,
            ppCost: ppCost !== null && ppCost !== undefined ? `${ppCost} PP` : null,
            ppSpent: ppSpent,
            actionTypeLabel: actionType ? (actionTypeLabels[actionType] || actionType) : null,
            gearName: gearName || null,
            energyTypes: energyTypes ? energyTypesLabel(energyTypes) : null
        };

        const html = await foundry.applications.handlebars.renderTemplate(
            "systems/sfrpg/templates/chat/mech-action-card.hbs",
            templateData
        );

        return ChatMessage.create({
            user: game.user.id,
            speaker: ChatMessage.getSpeaker({ actor: this }),
            content: html,
            style: CONST.CHAT_MESSAGE_STYLES.OTHER
        });
    }

    /**
     * Post the check unreliable controls owe when the pilot spends a full action.
     *
     * The system has no notion of that action, so it cannot be detected. The
     * button on the sheet is the operator saying they took it.
     *
     * @returns {Promise<ChatMessage|null>} The card, or null when the cockpit is sound.
     */
    async rollCockpitControlCheck() {
        const statuses = effectiveSystems(
            this.system.attributes.systems,
            this.getFlag("sfrpg", "systemOverrides") ?? {}
        );
        if (statuses.cockpit !== "inoperable") return null;

        return postChanceCard(this, {
            chance: 50,
            purpose: "cockpit",
            label: game.i18n.localize("SFRPG.MechSheet.SystemFailure.CockpitCheckLabel")
        });
    }

    /**
     * Activate or deactivate one of this mech's mission pods.
     *
     * Activating creates the pod's item templates on the mech and records their
     * ids; deactivating deletes those items again. Only one pod may be active at
     * a time.
     *
     * @param {string} podId Id of the mechMissionPod item
     * @param {boolean} active True to activate, false to deactivate
     * @param {Object} [options]
     * @param {boolean} [options.confirm] Ask before changing state
     * @returns {Promise<boolean>} True if the pod's state changed
     */
    async setMissionPodActive(podId, active, { confirm = true } = {}) {
        const pod = this.items.get(podId);
        if (!pod || pod.type !== "mechMissionPod") return false;
        if (!!pod.system.isActive === !!active) return false;

        if (active) {
            const activePod = this.items.find(i => i.type === "mechMissionPod" && i.system.isActive);
            if (activePod) {
                ui.notifications.warn(game.i18n.localize("SFRPG.MechSheet.MissionPod.OnlyOne"));
                return false;
            }
        }

        const prompt = active ? "Activate" : "Deactivate";
        if (confirm) {
            const confirmed = await Dialog.confirm({
                title: game.i18n.localize(`SFRPG.MechSheet.MissionPod.${prompt}ConfirmTitle`),
                content: `<p>${game.i18n.format(`SFRPG.MechSheet.MissionPod.${prompt}ConfirmPrompt`, { pod: pod.name })}</p>`,
                yes: () => true,
                no: () => false,
                defaultYes: false
            });

            if (!confirmed) return false;
        }

        if (active) {
            // Create items from the pod's item templates
            const itemTemplates = pod.system.itemTemplates || [];
            const createdItemIds = [];

            if (itemTemplates.length > 0) {
                const itemsToCreate = itemTemplates.map(template => {
                    const itemData = foundry.utils.deepClone(template);
                    // Remove _id so Foundry generates a new one
                    delete itemData._id;
                    // Mark as from mission pod
                    itemData.flags = itemData.flags || {};
                    itemData.flags.sfrpg = itemData.flags.sfrpg || {};
                    itemData.flags.sfrpg.fromMissionPod = pod.id;
                    return itemData;
                });

                const createdItems = await this.createEmbeddedDocuments("Item", itemsToCreate);
                for (const item of createdItems) {
                    createdItemIds.push(item.id);
                }
            }

            await pod.update({
                "system.isActive": true,
                "system.createdItemIds": createdItemIds
            });
        } else {
            // Remove the items this pod created, ignoring any already deleted
            const createdItemIds = pod.system.createdItemIds || [];
            const idsToDelete = createdItemIds.filter(id => this.items.has(id));
            if (idsToDelete.length > 0) {
                await this.deleteEmbeddedDocuments("Item", idsToDelete);
            }

            await pod.update({
                "system.isActive": false,
                "system.createdItemIds": []
            });
        }

        // The pod's items change the mech's derived stats, which are computed once
        // per data preparation rather than watched.
        this.prepareData();

        ui.notifications.info(`${pod.name} ${active ? "activated" : "deactivated"}.`);
        return true;
    }

    /**
     * Roll an action's declared bonus and arm it against this mech's next attack roll.
     *
     * Called from the dice link on the action's chat card rather than when the
     * action is used, so the player rolls the die themselves and sees the number
     * before committing to an attack.
     *
     * @param {string} formula The formula to roll, e.g. "1d4"
     * @param {Object} [options]
     * @param {string} [options.source] Name of the action arming the bonus
     * @param {number} [options.ppSpent] Power Points already spent, refunded if the bonus is disarmed
     * @param {string} [options.itemId] Weapon the bonus is restricted to, if any
     * @returns {Promise<number|null>} The rolled bonus, or null if one was already armed
     */
    async armMechAttackBonus(formula, { source = "", ppSpent = 0, itemId = null } = {}) {
        const armed = this.getFlag("sfrpg", "attackBonusOverride");
        if (armed) {
            ui.notifications.warn(game.i18n.format("SFRPG.MechSheet.AttackBonusOverride.AlreadyArmed", {
                source: armed.source,
                value: armed.value
            }));
            return null;
        }

        const roll = await new Roll(formula, this.getRollData()).evaluate();

        await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            flavor: game.i18n.format("SFRPG.MechSheet.AttackBonusOverride.RollFlavor", { source })
        });

        await this.setFlag("sfrpg", "attackBonusOverride", {
            source: source,
            formula: formula,
            value: roll.total,
            ppSpent: ppSpent,
            itemId: itemId
        });

        return roll.total;
    }

    /**
     * Roll a save bonus such as Resist's and arm it for the mech's next saving throw.
     *
     * In combat the bonus lasts until the combat turn changes, since Resist is
     * used "before attempting a saving throw" on whatever turn the save comes.
     *
     * @param {string} formula The formula to roll, e.g. "1d4"
     * @param {Object} [options]
     * @param {string} [options.source] Name of the action arming the bonus
     * @param {number} [options.ppSpent] Power Points already spent, refunded if the bonus is disarmed
     * @returns {Promise<number|null>} The rolled bonus, or null if one was already armed
     */
    async armMechSaveBonus(formula, { source = "", ppSpent = 0 } = {}) {
        const armed = this.activeSaveBonus();
        if (armed) {
            ui.notifications.warn(game.i18n.format("SFRPG.MechSheet.SaveBonusOverride.AlreadyArmed", {
                source: armed.source,
                value: armed.value
            }));
            return null;
        }

        const roll = await new Roll(formula, this.getRollData()).evaluate();

        await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            flavor: game.i18n.format("SFRPG.MechSheet.SaveBonusOverride.RollFlavor", { source })
        });

        const combat = game.combats.find(c => c.started && c.combatants.some(combatant => combatant.actor?.uuid === this.uuid));
        await this.setFlag("sfrpg", "saveBonusOverride", {
            source: source,
            formula: formula,
            value: roll.total,
            ppSpent: ppSpent,
            turn: saveBonusTurn(combat ?? null)
        });

        return roll.total;
    }

    /**
     * The save bonus armed on this mech, if it can still be used.
     *
     * @returns {{source: string, value: number, ppSpent: number}|null}
     */
    activeSaveBonus() {
        const armed = this.getFlag("sfrpg", "saveBonusOverride");
        if (!armed) return null;

        const combat = armed.turn ? game.combats.get(armed.turn.combatId) ?? null : null;
        return saveBonusActive(armed, combat) ? armed : null;
    }

    /**
     * The roll part an armed save bonus adds to a saving throw, and how to spend
     * it once the save is rolled.
     *
     * @returns {{part: {score: number, explanation: string}, spend: function(): Promise<void>}|null}
     */
    saveBonusRollPart() {
        if (this.type !== "mech") return null;
        const armed = this.activeSaveBonus();
        if (!armed) return null;

        return {
            part: {
                score: armed.value,
                explanation: game.i18n.format("SFRPG.MechSheet.SaveBonusOverride.Tag", {
                    source: armed.source,
                    value: armed.value
                })
            },
            spend: () => clearSystemFlag(this, "saveBonusOverride")
        };
    }

    /**
     * Ask what Hurl picks up, then grant the attack until the end of the mech's turn.
     *
     * Hurl can only be used on the mech's own turn. Outside combat there are no
     * turns, so it is always allowed and lasts until it is cancelled.
     *
     * The choices are object sizes worked out from the mech's own size, which
     * comes from its frame. A mech with no frame size gets the two damage levels
     * described in words instead.
     *
     * @returns {Promise<{damageLevel: string, sizeLabel: string}|null>} What was granted, or null if Hurl was refused or the dialog was closed.
     */
    async _grantHurlAttack() {
        if (!isActorsTurn(game.combat, this)) {
            ui.notifications.warn(game.i18n.format("SFRPG.MechSheet.Hurl.NotYourTurn", { name: this.name }));
            return null;
        }

        const sizeName = size => game.i18n.localize(SFRPG.actorSizes[size]);
        const sizes = hurlSizeOptions(this.system.attributes?.size, Object.keys(SFRPG.actorSizes));
        const choices = sizes
            ? sizes.map(o => ({
                damageLevel: o.damageLevel,
                sizeLabel: o.orSmaller
                    ? game.i18n.format("SFRPG.MechSheet.Hurl.OrSmaller", { size: sizeName(o.size) })
                    : sizeName(o.size)
            }))
            : [
                { damageLevel: HURL_DAMAGE_LEVELS.large, sizeLabel: game.i18n.localize("SFRPG.MechSheet.Hurl.SizeLarge") },
                { damageLevel: HURL_DAMAGE_LEVELS.small, sizeLabel: game.i18n.localize("SFRPG.MechSheet.Hurl.SizeSmall") }
            ];

        const picked = await foundry.applications.api.DialogV2.wait({
            window: { title: game.i18n.localize("SFRPG.MechSheet.Hurl.SizeTitle") },
            content: `<p>${game.i18n.localize("SFRPG.MechSheet.Hurl.SizePrompt")}</p>`,
            buttons: choices.map((c, i) => ({
                action: String(i),
                label: game.i18n.format("SFRPG.MechSheet.Hurl.Choice", {
                    size: c.sizeLabel,
                    damage: game.i18n.localize(`SFRPG.MechSheet.Hurl.Damage.${c.damageLevel}`)
                }),
                default: i === 0
            })),
            rejectClose: false
        });
        const choice = choices[Number(picked)];
        if (picked === null || picked === undefined || !choice) return null;

        const combat = game.combat?.started ? game.combat : null;
        await this.setFlag("sfrpg", "hurlAttack", {
            damageLevel: choice.damageLevel,
            sizeLabel: choice.sizeLabel,
            round: combat ? combat.round : null,
            turn: combat ? combat.turn : null
        });
        return choice;
    }

    /**
     * The weapon a granted Hurl attack rolls with, or null if none is granted.
     *
     * It is never saved to the mech. It is built fresh from the flag each time, as
     * an unsaved item whose parent is the mech, so the normal mech attack and damage
     * rolls handle it.
     *
     * @returns {Item|null}
     */
    getHurlWeapon() {
        const flag = this.getFlag("sfrpg", "hurlAttack");
        if (!hurlStillActive(flag, game.combat)) return null;

        const system = hurlWeaponSystem({
            tier: this.system.details?.tier,
            damageLevel: flag.damageLevel,
            damageTable: SFRPG.mechWeaponDamageByTier
        });
        if (!system) return null;

        return new CONFIG.Item.documentClass({
            name: game.i18n.localize("SFRPG.MechSheet.Actions.Special.Hurl.Name"),
            type: "mechWeapon",
            img: "icons/svg/barrel.svg",
            system
        }, { parent: this });
    }

    /**
     * Give up a granted Hurl attack before the turn ends.
     *
     * @returns {Promise<void>}
     */
    async cancelHurlAttack() {
        if (this.getFlag("sfrpg", "hurlAttack")) await clearSystemFlag(this, "hurlAttack");
    }

    /**
     * Cancel a damage level override that has not been rolled yet, refunding the
     * Power Points that armed it.
     *
     * @returns {Promise<number|null>} The Power Points refunded, or null if no
     *                                 override was armed
     */
    async cancelMechDamageOverride() {
        return this._cancelMechOverride("damageLevelOverride", "SFRPG.MechSheet.DamageLevelOverride.Cancelled");
    }

    /**
     * Cancel an attack bonus that has not been rolled against yet, refunding the
     * Power Points that armed it.
     *
     * @returns {Promise<number|null>} The Power Points refunded, or null if no
     *                                 bonus was armed
     */
    async cancelMechAttackBonus() {
        return this._cancelMechOverride("attackBonusOverride", "SFRPG.MechSheet.AttackBonusOverride.Cancelled");
    }

    /**
     * Cancel a save bonus that has not been rolled against yet, refunding the
     * Power Points that armed it.
     *
     * @returns {Promise<number|null>} The Power Points refunded, or null if no
     *                                 bonus was armed
     */
    async cancelMechSaveBonus() {
        return this._cancelMechOverride("saveBonusOverride", "SFRPG.MechSheet.SaveBonusOverride.Cancelled");
    }

    /**
     * Accurate Strikes on this mech, if it still applies.
     *
     * @returns {{source: string, ppSpent: number, turn: object|null}|null}
     */
    activePilotingRanks() {
        const armed = this.getFlag("sfrpg", "pilotingRanksOverride");
        if (!armed) return null;

        const combat = armed.turn ? game.combats.get(armed.turn.combatId) ?? null : null;
        return pilotingRanksActive(armed, combat) ? armed : null;
    }

    /**
     * Cancel Accurate Strikes, refunding the Power Points that armed it.
     *
     * @returns {Promise<number|null>} The Power Points refunded, or null if it was not armed
     */
    async cancelMechPilotingRanks() {
        return this._cancelMechOverride("pilotingRanksOverride", "SFRPG.MechSheet.PilotingRanksOverride.Cancelled");
    }

    /**
     * Put the mech back to full Hit Points with every component Nominal, and let
     * its Hit Point thresholds post System Failure cards again.
     *
     * A player's reset carries a report in the same update, which the GM's
     * session turns into a message only GMs can see. The player's own session
     * cannot post it, because a user always sees the whispers they write.
     *
     * @returns {Promise<Actor|null>} The mech, or null when the user does not own it.
     */
    async resetSystemFailures() {
        if (!this.isOwner) return null;

        const { update, changed } = systemResetUpdate({
            systems: this.system.attributes.systems,
            hpMax: this.system.attributes.hp.max,
            spMax: this.system.attributes.sp.max
        });
        if (!game.user.isGM) {
            update["flags.sfrpg.resetReport"] = {
                id: foundry.utils.randomID(8),
                user: game.user.id,
                hpFrom: this.system.attributes.hp.value,
                hpTo: this.system.attributes.hp.max,
                spFrom: this.system.attributes.sp.value,
                spTo: this.system.attributes.sp.max,
                systems: changed
            };
        }
        // Hit Points go up here, so this update cannot post a failure card.
        await this.update(update);

        if (this.getFlag("sfrpg", "systemFailures")) await clearSystemFlag(this, "systemFailures");
        if (this.getFlag("sfrpg", "emergencySphereUsed")) await clearSystemFlag(this, "emergencySphereUsed");
        await this.setFlag("sfrpg", "failureEpoch", foundry.utils.randomID(8));

        // An auxiliary system an inoperable component stopped works again once
        // the component is Nominal.
        for (const system of this.items.filter(item => item.getFlag("sfrpg", "disabledByFailure"))) {
            await clearSystemFlag(system, "disabledByFailure");
        }

        ui.notifications.info(game.i18n.format("SFRPG.MechSheet.SystemFailure.ResetDone", { name: this.name }));
        return this;
    }

    /**
     * Clear one of the mech's armed overrides and hand back what it cost.
     *
     * The refund is capped at the mech's maximum so replenishing Power Points
     * before disarming can't push the pool past full.
     *
     * @private
     * @param {string} flag Name of the flag under the sfrpg scope
     * @param {string} messageKey Localization key for the notification
     * @returns {Promise<number|null>} The Power Points refunded, or null if the flag was not set
     */
    async _cancelMechOverride(flag, messageKey) {
        const override = this.getFlag("sfrpg", flag);
        if (!override) return null;

        await clearSystemFlag(this, flag);

        const refund = override.ppSpent || 0;
        if (refund > 0) {
            const pp = this.system.attributes.pp;
            await this.update({
                "system.attributes.pp.value": Math.min(pp.value + refund, pp.max)
            });
        }

        ui.notifications.info(game.i18n.format(messageKey, {
            source: override.source,
            amount: refund
        }));

        return refund;
    }

    /**
     * The started combat the mech is in, if any.
     *
     * @returns {Combat|null}
     */
    _mechCombat() {
        return game.combats.find(c => c.started && c.combatants.some(combatant => combatant.actor?.uuid === this.uuid)) ?? null;
    }

    /**
     * Post a core template's card to everyone.
     *
     * @param {string} key The localization key under SFRPG.MechSheet.CoreTemplate.
     * @param {object} data The values for the message.
     */
    async _postCoreTemplateCard(key, data) {
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            content: `<p>${game.i18n.format(`SFRPG.MechSheet.CoreTemplate.${key}`, { name: this.name, ...data })}</p>`
        });
    }

    /**
     * With an Aeon core, an operator spends an unused spell slot to give the mech PP
     * equal to half the slot's level, once per round.
     *
     * @returns {Promise<number|null>} The PP gained, or null when nothing was spent.
     */
    async useAeonSlot() {
        if (coreTemplateKind(this.items) !== "aeon") return null;
        const combat = this._mechCombat();
        if (usedThisRound(this.getFlag("sfrpg", "aeonUsed"), combat)) {
            ui.notifications.warn(game.i18n.localize("SFRPG.MechSheet.CoreTemplate.AeonUsedThisRound"));
            return null;
        }

        const operators = mechOperators(this).filter(operator => operator.isOwner);
        const slots = aeonSlots(operators);
        if (slots.length === 0) {
            ui.notifications.warn(game.i18n.localize("SFRPG.MechSheet.CoreTemplate.AeonNoSlots"));
            return null;
        }

        const options = slots.map((slot, i) => `<option value="${i}">${game.i18n.format("SFRPG.MechSheet.CoreTemplate.AeonSlotOption", {
            operator: slot.operatorName,
            level: slot.level,
            left: slot.value,
            pp: aeonPowerPoints(slot.level)
        })}</option>`).join("");
        const picked = await foundry.applications.api.DialogV2.prompt({
            window: { title: game.i18n.localize("SFRPG.MechSheet.CoreTemplate.AeonTitle") },
            content: `<div class="form-group"><select name="slot">${options}</select></div>`,
            ok: { callback: (event, button) => Number(button.form.elements.slot.value) },
            rejectClose: false
        });
        const slot = slots[picked];
        if (!slot) return null;

        const operator = operators.find(o => o.id === slot.operatorId);
        const gained = aeonPowerPoints(slot.level);
        const pp = this.system.attributes.pp;
        const current = Math.min((pp.value || 0) + gained, pp.max);
        await operator.update({ [slot.path]: slot.value - 1 });
        await this.update({
            "system.attributes.pp.value": Math.max(current, pp.value || 0),
            "flags.sfrpg.aeonUsed": combat ? { combatId: combat.id, round: combat.round } : null
        });
        await this._postCoreTemplateCard("AeonSpent", { operator: operator.name, level: slot.level, amount: gained });
        return gained;
    }

    /**
     * With a Junker core's Salvage, a target of at least half the mech's tier gives
     * +1 PP rate, +2 maximum PP, and fast healing for 1 round per 4 levels or CR.
     *
     * @returns {Promise<number|null>} The rounds the bonus lasts, or null when nothing was salvaged.
     */
    async useSalvage() {
        if (coreTemplateKind(this.items) !== "junker") return null;
        const tier = this.system.details.tier;
        const level = await foundry.applications.api.DialogV2.prompt({
            window: { title: game.i18n.localize("SFRPG.MechSheet.CoreTemplate.SalvageTitle") },
            content: `<div class="form-group"><label>${game.i18n.localize("SFRPG.MechSheet.CoreTemplate.SalvageLevel")}</label>`
                + `<input type="number" name="level" min="0" value="${Math.ceil(tier / 2)}"></div>`,
            ok: { callback: (event, button) => Number(button.form.elements.level.value) },
            rejectClose: false
        });
        if (level === null || level === undefined) return null;

        const rounds = salvageRounds(level, tier);
        if (!rounds) {
            ui.notifications.warn(game.i18n.format(rounds === null
                ? "SFRPG.MechSheet.CoreTemplate.SalvageTooLow"
                : "SFRPG.MechSheet.CoreTemplate.SalvageNoRounds", { minimum: Math.ceil(tier / 2) }));
            return null;
        }

        await this.setFlag("sfrpg", "salvageBoost", { rounds });
        await this._postCoreTemplateCard("SalvageUsed", { rounds, healing: salvageFastHealing(tier) });
        return rounds;
    }

    /**
     * End a Junker core's salvage bonus early, and take the PP above the
     * maximum it raised.
     */
    async cancelSalvage() {
        await this.update({ "flags.sfrpg.salvageBoost": null });
        const pp = this.system.attributes.pp;
        if (!this.getFlag("sfrpg", "scrapperSurplus") && pp.value > pp.max) {
            await this.update({ "system.attributes.pp.value": pp.max });
        }
    }

    /**
     * Choose the light a Photosynthesizer core is in. In combat it takes effect
     * at the start of the mech's turn; outside combat it takes effect at once.
     *
     * @param {string|null} light A key of LIGHT_LEVELS, or null for none chosen.
     */
    async setLightLevel(light) {
        const update = { "flags.sfrpg.lightLevel": light || null };
        if (!this._mechCombat()) update["flags.sfrpg.appliedLight"] = light || null;
        await this.update(update);
    }

    /**
     * Spend a weapon's PP cost for an attack that was rolled, and tell the
     * mech's owners and the GMs.
     *
     * @param {Item} weapon The weapon that attacked.
     * @param {number} cost The PP the attack costs.
     */
    async spendAttackPowerPoints(weapon, cost) {
        const pp = this.system.attributes.pp;
        const current = Math.max(0, (pp.value || 0) - cost);
        await this.update({ "system.attributes.pp.value": current }, { mechPointsReported: true });
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            content: `<p>${game.i18n.format("SFRPG.MechSheet.Weapon.AttackPPSpent", { name: this.name, weapon: weapon.name, amount: cost, current, max: pp.max })}</p>`,
            whisper: game.users.filter(u => u.isGM || this.testUserPermission(u, "OWNER")).map(u => u.id)
        });
    }
};
