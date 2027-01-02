import WeeklyVisitors, { WEEKLY_VISITORS_ID } from '../models/WeeklyVisitors.js';

/** { people, throughDay } or null. */
export const readWeeklyVisitors = () =>
  WeeklyVisitors.findById(WEEKLY_VISITORS_ID).select('people throughDay').lean().maxTimeMS(3000);

export const saveWeeklyVisitors = (figure) =>
  WeeklyVisitors.updateOne({ _id: WEEKLY_VISITORS_ID }, { $set: figure }, { upsert: true, runValidators: true });
