/** Product questions: mapping the server's rows and the ask form. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUESTION_MAX, questionProblem, toQuestion } from '../rules.ts';

test('a question maps, and a row that cannot be shown is dropped', () => {
  assert.deepEqual(toQuestion({ _id: 'q1', question: ' Fits Creta & Venue? ', answer: 'Yes', userName: 'Asha', createdAt: '2026-12-01T00:00:00Z' }), {
    id: 'q1', question: 'Fits Creta & Venue?', answer: 'Yes', askedBy: 'Asha', createdAt: '2026-12-01T00:00:00Z',
  });
  assert.equal(toQuestion({ _id: 'q1', question: 'x?', answer: 'y' }).askedBy, 'Customer');
  for (const bad of [null, 'x', {}, { _id: 'q', question: 'x?' }, { question: 'x?', answer: 'y' }, { _id: 5, question: 'x?', answer: 'y' }]) {
    assert.equal(toQuestion(bad), null);
  }
});

test('length limits match the server, ignoring outer spaces', () => {
  assert.match(questionProblem('   short   '), /at least 10/);
  assert.equal(questionProblem('Fits i20?!'), '');
  assert.equal(questionProblem('x'.repeat(QUESTION_MAX)), '');
  assert.match(questionProblem('x'.repeat(QUESTION_MAX + 1)), /under 500/);
});
