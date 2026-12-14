import mongoose from "mongoose";
import crypto from "crypto";

// One row each time a member earns or spends loyalty points. User.loyalty.points is the sum of these rows.
export const POINTS_REASONS = [
  "rental-completed",    // earned: the rental was returned
  "on-time-return",      // earned: returned by the end date
  "clean-return",        // earned: returned without a damage report
  "redeemed",            // spent: taken off a reservation's delivery fee at checkout
  "redemption-returned", // given back: the reservation was cancelled or rejected
];

const pointsTransactionSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => `PTS-${crypto.randomBytes(4).toString("hex")}` },
    user: { type: String, ref: "User", required: true },
    amount: { type: Number, required: true, validate: Number.isInteger }, // positive = earned, negative = spent
    reason: { type: String, enum: POINTS_REASONS, required: true },
    reservation: { type: String, ref: "Reservation" },
    multiplier: { type: Number, default: 1, min: 1 }, // the membership tier multiplier when the points were earned
  },
  { timestamps: true, collection: "points_transactions" }
);

// a reservation can earn (or spend) points for each reason only once, so a retried request never counts twice
pointsTransactionSchema.index(
  { reservation: 1, reason: 1 },
  { unique: true, partialFilterExpression: { reservation: { $type: "string" } } }
);
// the member's history page, newest first
pointsTransactionSchema.index({ user: 1, createdAt: -1 });

export const PointsTransaction = mongoose.model("PointsTransaction", pointsTransactionSchema);
