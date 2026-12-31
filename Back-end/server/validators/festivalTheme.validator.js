import { body } from 'express-validator';
import { FESTIVAL_THEME_KEYS } from '../config/festivalThemes.js';

/** PUT /festival-theme/admin — shape only; window ordering is checked in the controller. */
export const validateUpdateFestivalTheme = [
  body('enabled').isBoolean().withMessage('enabled must be true or false').toBoolean(),
  body('themeKey').optional().isIn(FESTIVAL_THEME_KEYS).withMessage('Unknown festival theme'),
  // The queued theme: null clears it; otherwise it needs a known key and a start.
  body('next').optional({ nullable: true }).isObject().withMessage('The next theme is not valid'),
  body('next.themeKey').if((_v, { req }) => Boolean(req.body.next))
    .isIn(FESTIVAL_THEME_KEYS).withMessage('Unknown next festival theme'),
  body('next.startsAt').if((_v, { req }) => Boolean(req.body.next))
    .isISO8601().withMessage('The next theme needs a start date and time'),
  body('next.endsAt').optional({ nullable: true, checkFalsy: true })
    .isISO8601().withMessage('The next theme’s end must be a date and time'),
  body('startsAt').optional({ nullable: true, checkFalsy: true })
    .isISO8601().withMessage('Start must be a date and time'),
  body('endsAt').optional({ nullable: true, checkFalsy: true })
    .isISO8601().withMessage('End must be a date and time'),
];
