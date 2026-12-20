/**
 * Set up training (lib/trainingPaths.ts): the same edits and checks as RV web's
 * PathEditor.
 */
import {
  addLesson, addOption, blankChoice, blankWritten, OPTIONS_MAX, pathProblem, removeLesson, removeOption, setOption,
} from '../src/lib/trainingPaths';
import type { PathQuestion } from '../src/api/learn';

const choice = (over: Partial<PathQuestion> = {}): PathQuestion => ({ ...blankChoice(), text: 'Q?', options: ['A', 'B', 'C'], correct: 1, ...over });

describe('lessons', () => {
  test('a lesson is added once, at the chosen stage', () => {
    const one = addLesson([], { id: 'l1', title: 'One' }, 'week1');
    expect(one).toEqual([{ stage: 'week1', lessonId: 'l1', title: 'One' }]);
    expect(addLesson(one, { id: 'l1', title: 'One' }, 'day1')).toBe(one);
    expect(addLesson(one, undefined, 'day1')).toBe(one);
  });

  test('removing a lesson unlinks the questions that pointed at it', () => {
    const items = addLesson(addLesson([], { id: 'l1', title: 'One' }, 'day1'), { id: 'l2', title: 'Two' }, 'day1');
    const r = removeLesson(items, [choice({ lessonId: 'l1' }), choice({ lessonId: 'l2' })], 'l1');
    expect(r.items.map((i) => i.lessonId)).toEqual(['l2']);
    expect(r.questions.map((q) => q.lessonId)).toEqual(['', 'l2']);
  });
});

describe('options', () => {
  test('removing an option keeps the right answer on the same option', () => {
    expect(removeOption(choice({ correct: 2 }), 0)).toMatchObject({ options: ['B', 'C'], correct: 1 });
    expect(removeOption(choice({ correct: 1 }), 1)).toMatchObject({ options: ['A', 'C'], correct: null });
    expect(removeOption(choice({ correct: 0 }), 2)).toMatchObject({ options: ['A', 'B'], correct: 0 });
    // Never below two options.
    const two = choice({ options: ['A', 'B'] });
    expect(removeOption(two, 0)).toBe(two);
  });

  test('adding stops at the maximum; setting changes one option', () => {
    const full = choice({ options: Array.from({ length: OPTIONS_MAX }, (_, i) => `o${i}`) });
    expect(addOption(full)).toBe(full);
    expect(addOption(choice()).options).toHaveLength(4);
    expect(setOption(choice(), 0, 'Z').options).toEqual(['Z', 'B', 'C']);
  });
});

describe('pathProblem', () => {
  test('title and team', () => {
    expect(pathProblem({ title: ' ', team: 'sales', questions: [] }, true)).toMatch(/job title/);
    expect(pathProblem({ title: 'x'.repeat(101), team: 'sales', questions: [] }, true)).toMatch(/under 100/);
    expect(pathProblem({ title: 'Exec', team: '', questions: [] }, true)).toBe('Choose a team.');
    // An edit keeps its team; none is sent.
    expect(pathProblem({ title: 'Exec', team: '', questions: [] }, false)).toBe('');
  });

  test('questions: text, options, duplicates and the right answer', () => {
    const p = (q: PathQuestion) => pathProblem({ title: 'Exec', team: 'sales', questions: [q] }, true);
    expect(p(choice({ text: '' }))).toBe('Question 1 needs some text.');
    expect(p(choice({ options: ['A', ' '] }))).toBe('Question 1 has an empty option.');
    expect(p(choice({ options: ['A', 'A '] }))).toBe('Question 1 has the same option twice.');
    expect(p(choice({ correct: null }))).toBe('Question 1 needs the right answer marked.');
    expect(p(choice({ correct: 3 }))).toBe('Question 1 needs the right answer marked.');
    expect(p({ ...blankWritten(), text: 'Explain' })).toBe('');
    expect(p(choice())).toBe('');
  });
});
