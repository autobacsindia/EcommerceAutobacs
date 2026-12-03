/**
 * The fields a follow-up row is created with, from the step a source produced.
 * One place, so the sweep and an admin's "Assign to…" (which may create the row
 * before the sweep reaches the step) write identical rows.
 */
export const rowSeed = (step, doc, source, owner) => ({
  ...source.rowFields(step, doc),
  stage: step.stage,
  team: step.team,
  itemKind: step.itemKind,
  itemId: step.itemId,
  itemName: step.itemName,
  enteredAt: step.enteredAt,
  dueAt: step.dueAt,
  remindAt: step.remindAt,
  owner,
});
