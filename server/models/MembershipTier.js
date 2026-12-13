import mongoose from "mongoose";

const membershipTierSchema = new mongoose.Schema(
  {
    _id: { type: String }, // = tier name
    tier: { type: String, trim: true, default: "Basic", required: true, unique: true },
    annual_fee: { type: Number, default: 0, min: 0 },
    deposit_discount: { type: Number, default: 0, min: 0, max: 100 }, // %
    pointsMultiplier: { type: Number, default: 1, min: 1 }, // loyalty points earned = base points x this
    waitlistPriority: { type: Number, min: 1, validate: Number.isInteger },
    maxConcurrentReservations: { type: Number, min: 1, validate: Number.isInteger },
  },
  { timestamps: true }
);
// use the tier as the _id
membershipTierSchema.pre("validate", function () {
  if (!this._id) this._id = this.tier;
});

export const MembershipTier = mongoose.model("MembershipTier", membershipTierSchema);
