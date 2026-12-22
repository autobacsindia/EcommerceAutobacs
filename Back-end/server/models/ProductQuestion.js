import mongoose from "mongoose";

const ProductQuestionSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
    required: true
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  userName: {
    type: String,
    required: true
  },
  email: {
    type: String
  },
  question: {
    type: String,
    required: true,
    trim: true,
    maxlength: 500
  },
  answer: {
    type: String,
    trim: true
  },
  status: {
    type: String,
    enum: ["pending", "answered", "rejected"],
    default: "pending"
  },
  isPublic: {
    type: Boolean,
    default: false
  }
}, { timestamps: true });

/*
  The product page's answered questions, newest first (keyset on createdAt, _id),
  and the staff queue per status. Without them both lists read the whole
  collection: measured 20,000 docs examined to return 21 (tests/reviewQnaQueries).
  Built in prod by the safety net in config/db.js (autoIndex is off there).
*/
ProductQuestionSchema.index({ product: 1, status: 1, isPublic: 1, createdAt: -1, _id: -1 });
ProductQuestionSchema.index({ status: 1, createdAt: -1, _id: -1 });

export default mongoose.model("ProductQuestion", ProductQuestionSchema);
