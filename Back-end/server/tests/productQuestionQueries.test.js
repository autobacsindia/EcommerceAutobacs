/**
 * The product page's question list and the staff queue must be served by an
 * index, not by reading the whole collection. If this fails, compare the queries
 * in routes/productQuestions.js with the indexes in models/ProductQuestion.js.
 */
import mongoose from 'mongoose';

const dbHandler = await import('./db-handler.js');
const { default: ProductQuestion } = await import('../models/ProductQuestion.js');

beforeAll(async () => { await dbHandler.connect(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

const examined = async (query) => {
  const plan = await ProductQuestion.collection.find(query).sort({ createdAt: -1, _id: -1 }).limit(21).explain('executionStats');
  return { docs: plan.executionStats.totalDocsExamined, n: plan.executionStats.nReturned };
};

it('product page and staff queue stay on an index', async () => {
  await ProductQuestion.init();
  const products = Array.from({ length: 50 }, () => new mongoose.Types.ObjectId());
  await ProductQuestion.collection.insertMany(Array.from({ length: 5_000 }, (_, i) => ({
    product: products[i % 50], userName: 'x', question: `Question ${i}?`,
    status: ['answered', 'pending', 'rejected'][i % 3], isPublic: i % 3 === 0,
    createdAt: new Date(Date.UTC(2025, 0, 1) + i * 60_000),
  })));
  const page = await examined({ product: products[7], isPublic: true, status: 'answered' });
  const queue = await examined({ status: 'pending' });
  expect(page).toEqual({ docs: 21, n: 21 });
  expect(queue).toEqual({ docs: 21, n: 21 });
}, 60_000);
