/**
 * Staff problems validation: shape and bounds only. Who may do what, and the
 * cleaning of every field, is services/staffProblemService.js.
 */
import { body, param, query } from 'express-validator';
import mongoose from 'mongoose';
import { STAFF_PROBLEM_OUTCOMES, STAFF_PROBLEM_STATUSES } from '../config/staffProblems.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';
import { PROBLEM_SORTS, PROBLEM_TABS } from '../services/staffProblemService.js';

const isObjectId = (v) => mongoose.Types.ObjectId.isValid(v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const validateProblemId = [param('id').custom(isObjectId).withMessage('Invalid problem id')];
export const validateProblemFileName = [
  ...validateProblemId,
  param('name').isString().isLength({ min: 1, max: 140 }).withMessage('Invalid file'),
  query('download').optional().isIn(['0', '1']).withMessage('Invalid download'),
];
export const validateProblemList = [
  query('tab').optional().isIn(PROBLEM_TABS).withMessage('Invalid tab'),
  query('status').optional({ values: 'falsy' }).isIn(STAFF_PROBLEM_STATUSES).withMessage('Invalid status'),
  query('team').optional({ values: 'falsy' }).isIn(STAFF_TEAM_VALUES).withMessage('Invalid department'),
  query('from').optional({ values: 'falsy' }).matches(DAY).withMessage('Invalid date'),
  query('to').optional({ values: 'falsy' }).matches(DAY).withMessage('Invalid date'),
  query('q').optional().isString().isLength({ max: 100 }).withMessage('Search is too long'),
  query('sort').optional().isIn(PROBLEM_SORTS).withMessage('Invalid sort'),
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('Invalid page size'),
];
export const validateProblemCreate = [
  body('title').isString().withMessage('A title is required.'),
  body('description').optional().isString(),
  body('clientId').optional().isString().isLength({ max: 64 }),
];
export const validateProblemUpdate = [
  ...validateProblemId,
  body('title').optional().isString(),
  body('description').optional().isString(),
];
export const validateAttempt = [
  ...validateProblemId,
  body('text').isString().withMessage('Say what you tried.'),
  body('outcome').isIn(STAFF_PROBLEM_OUTCOMES).withMessage('Say whether it worked.'),
];
export const validateResolve = [
  ...validateProblemId,
  body('resolution').isString().withMessage('Write how you solved it.'),
];
