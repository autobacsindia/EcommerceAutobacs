import { createLucideIcon } from 'lucide-react';

/**
 * Sprocket's nav icon: a bicycle chain-wheel — a ring with ten straight teeth
 * and five lightening holes, so it never reads as the Settings gear (rounded
 * teeth, one hole). Built with lucide's own factory, so it takes the same
 * props and sizing as every other menu icon.
 */
const SprocketIcon = createLucideIcon('sprocket', [
  ['circle', { cx: '12', cy: '12', r: '7.5', key: 'ring' }],
  ['circle', { cx: '12', cy: '12', r: '1.6', key: 'hub' }],
  ['line', { x1: '19.5', y1: '12', x2: '22', y2: '12', key: 't0' }],
  ['line', { x1: '18.07', y1: '16.41', x2: '20.09', y2: '17.88', key: 't1' }],
  ['line', { x1: '14.32', y1: '19.13', x2: '15.09', y2: '21.51', key: 't2' }],
  ['line', { x1: '9.68', y1: '19.13', x2: '8.91', y2: '21.51', key: 't3' }],
  ['line', { x1: '5.93', y1: '16.41', x2: '3.91', y2: '17.88', key: 't4' }],
  ['line', { x1: '4.5', y1: '12', x2: '2', y2: '12', key: 't5' }],
  ['line', { x1: '5.93', y1: '7.59', x2: '3.91', y2: '6.12', key: 't6' }],
  ['line', { x1: '9.68', y1: '4.87', x2: '8.91', y2: '2.49', key: 't7' }],
  ['line', { x1: '14.32', y1: '4.87', x2: '15.09', y2: '2.49', key: 't8' }],
  ['line', { x1: '18.07', y1: '7.59', x2: '20.09', y2: '6.12', key: 't9' }],
  ['circle', { cx: '12', cy: '7.6', r: '1', key: 'h0' }],
  ['circle', { cx: '16.18', cy: '10.64', r: '1', key: 'h1' }],
  ['circle', { cx: '14.59', cy: '15.56', r: '1', key: 'h2' }],
  ['circle', { cx: '9.41', cy: '15.56', r: '1', key: 'h3' }],
  ['circle', { cx: '7.82', cy: '10.64', r: '1', key: 'h4' }],
]);

export default SprocketIcon;
