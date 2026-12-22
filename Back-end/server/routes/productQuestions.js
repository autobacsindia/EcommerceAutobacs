import express from "express";
import productQuestionRepository from "../repositories/productQuestionRepository.js";
import Product from "../models/Product.js";
import { protect, admin, adminOrTeams } from "../middleware/authMiddleware.js";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import AppError from "../utils/AppError.js";
import { enqueueNotification } from "../queue/queues.js";
import { 
  validateProductQuestion, 
  validateProductQuestionAnswer, 
  validateProductQuestionQuery,
  validateIdParam,
  validateProductIdParam
} from "../middleware/validationMiddleware.js";
import { cleanText } from "../utils/htmlSanitizer.js";
import { questionSubmitRateLimit, questionAnswerRateLimit } from "../middleware/rateLimitMiddleware.js";
import { httpCache } from "../middleware/httpCache.js";
import { invalidateCache } from "../middleware/cacheMiddleware.js";
import { revalidateFrontendTags } from "../services/frontendRevalidator.js";
import { keysetPage } from "../utils/listQuery.js";

const router = express.Router();

// Clear the public Q&A cache for one product and refresh its PDP (which lists
// answered questions). Answering/deleting are the only writes that change what
// the public GET returns.
const invalidateQuestionCaches = async (productId) => {
  if (!productId) return;
  invalidateCache(`questions:product:${productId}`);
  const product = await Product.findById(productId).select('slug');
  if (product?.slug) revalidateFrontendTags([`product:${product.slug}`]);
};

const NEWEST = { newest: { field: "createdAt", dir: -1, type: "date" } };
const pageSizeOf = (raw, def, max) => Math.max(1, Math.min(max, parseInt(raw, 10) || def));
const cursorOf = (raw) => (typeof raw === "string" && raw ? raw : null);

/*
  What the public may see of a question. The documents also hold the asker's
  email and account id — the public list used to return whole documents, which
  published every asker's email address to anyone reading the product page.
*/
const PUBLIC_FIELDS = "userName question answer createdAt updatedAt";

// Only the first name goes on the product page, never the full name.
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "Customer";
const toPublic = (q) => ({ ...q, userName: firstName(q.userName) });

// Who reads the queue, answers and hides: the GTM team, and admins. Deleting stays admin-only.
const questionStaff = adminOrTeams("sales");

// @desc    Submit a question. Held until staff publish an answer.
// @route   POST /api/product-questions
// @access  Signed-in customers
router.post("/", protect, questionSubmitRateLimit, validateProductQuestion, asyncHandler(async (req, res) => {
  const { productId, question } = req.body;

  // AppError, not `res.status(404); throw new Error(...)` — errorHandler reads the
  // status off the error and ignores res, so the bare form returned 500 (and paged
  // on-call) for a customer asking about a deleted product.
  const product = await Product.findById(productId);
  if (!product) {
    throw new AppError("Product not found", 404);
  }

  const safeQuestion = cleanText(question);
  if (safeQuestion.length < 10) {
    throw new AppError("Question must be at least 10 characters long", 400);
  }

  // A double tap (or a retry after a dropped response) sends the same question
  // twice; answer the second with the first instead of queueing a duplicate.
  const duplicate = await productQuestionRepository.findOne({
    product: productId, user: req.user._id, question: safeQuestion, status: "pending",
  }).lean();
  if (duplicate) {
    return res.status(200).json({
      success: true,
      data: duplicate,
      message: "Question submitted successfully. It will be answered shortly.",
    });
  }

  // The name and email come from the account, never from the request.
  const productQuestion = await productQuestionRepository.create({
    product: productId,
    user: req.user._id,
    userName: req.user.name || "Customer",
    email: req.user.email,
    question: safeQuestion
  });

  // Open a linked support ticket so the question lands in the same inbox as
  // everything else. Enqueued (never inline) so a support-side hiccup cannot
  // fail the customer's submission.
  enqueueNotification('create-support-ticket', {
    sourceModel: 'ProductQuestion',
    sourceId: productQuestion._id.toString(),
  });

  res.status(201).json({
    success: true,
    data: productQuestion,
    message: "Question submitted successfully. It will be answered shortly."
  });
}));

// @desc    Answered questions for a product, newest first, one keyset page at a
//          time (?cursor=&limit=). Unanswered and rejected questions never appear.
// @route   GET /api/product-questions/product/:id
// @access  Public
router.get("/product/:id", validateProductIdParam, httpCache('QA_PRODUCT'), asyncHandler(async (req, res) => {
  const page = await keysetPage({
    query: { product: req.params.id, isPublic: true, status: "answered" },
    sorts: NEWEST,
    sortName: "newest",
    cursor: cursorOf(req.query.cursor),
    pageSize: pageSizeOf(req.query.limit, 20, 50),
    find: (query, { sort, limit }) => productQuestionRepository.find(query)
      .select(PUBLIC_FIELDS).sort(sort).limit(limit).lean(),
  });

  res.json({
    success: true,
    count: page.items.length,
    data: page.items.map(toPublic),
    nextCursor: page.nextCursor,
  });
}));

// @desc    Get all questions (GTM team and admins)
// @route   GET /api/product-questions/admin
// @access  GTM team and admins
router.get("/admin", protect, questionStaff, validateProductQuestionQuery, asyncHandler(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const filter = {};
  if (req.query.status) filter.status = req.query.status;

  const page = await keysetPage({
    query: filter,
    sorts: NEWEST,
    sortName: "newest",
    cursor: cursorOf(req.query.cursor),
    pageSize: pageSizeOf(req.query.limit, 20, 50),
    find: (query, { sort, limit }) => productQuestionRepository.find(query)
      .populate("product", "name slug")
      .sort(sort).limit(limit).lean(),
  });

  res.json({
    success: true,
    data: page.items,
    nextCursor: page.nextCursor,
  });
}));

// @desc    Answer a question
// @route   PUT /api/product-questions/:id/answer
// @access  GTM team and admins
router.put("/:id/answer", protect, questionStaff, questionAnswerRateLimit, validateIdParam, validateProductQuestionAnswer, asyncHandler(async (req, res) => {
  const { answer, isPublic } = req.body;
  
  const question = await productQuestionRepository.findById(req.params.id);

  if (!question) {
    throw new AppError("Question not found", 404);
  }

  const safeAnswer = cleanText(answer);
  if (!safeAnswer) throw new AppError("Answer is required", 400);
  question.answer = safeAnswer;
  question.status = "answered";
  question.isPublic = isPublic !== undefined ? isPublic : true;
  
  await question.save();

  // Q&A lives solely in the ProductQuestion collection. The legacy embedded
  // Product.qna field was removed; questions are read back via this route's GET.
  await invalidateQuestionCaches(question.product);

  res.json({
    success: true,
    data: question
  });
}));

// @desc    Reject a question (never shown publicly)
// @route   PUT /api/product-questions/:id/reject
// @access  GTM team and admins
router.put("/:id/reject", protect, questionStaff, questionAnswerRateLimit, validateIdParam, asyncHandler(async (req, res) => {
  const question = await productQuestionRepository.findById(req.params.id);
  if (!question) {
    throw new AppError("Question not found", 404);
  }
  const wasPublic = question.status === "answered" && question.isPublic;
  question.status = "rejected";
  question.isPublic = false;
  await question.save();
  // Only a question that was on the product page changes what the public sees.
  if (wasPublic) await invalidateQuestionCaches(question.product);

  res.json({ success: true, data: question });
}));

// @desc    Delete a question
// @route   DELETE /api/product-questions/:id
// @access  Private/Admin
router.delete("/:id", protect, admin, asyncHandler(async (req, res) => {
  const question = await productQuestionRepository.findById(req.params.id);

  if (!question) {
    throw new AppError("Question not found", 404);
  }

  await productQuestionRepository.deleteOne({ _id: question._id });
  await invalidateQuestionCaches(question.product);

  res.json({
    success: true,
    message: "Question deleted successfully"
  });
}));

export default router;
