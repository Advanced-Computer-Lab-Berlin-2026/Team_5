import mongoose from "mongoose";
import crypto from "crypto";
import fileSchema from "./fileSchema.js";


const userSchema = new mongoose.Schema(
  {
    // ---- top level: login, role, money, links ----
    _id: { type: String }, // = username
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true }, // already a bcrypt hash
    role: { type: String, enum: ["member", "lender", "admin"], default: "member" },
    trustScore: { type: Number, default: 50, min: 0, max: 100 },
    wallet: { type: Number, default: 0 }, // in Martinies ₥ :p  can be negative: money still owed after a damage case
    reservationCheckoutVersion: { type: Number, default: 0 },
    suspended: { type: Boolean, default: false },

    // ---- group: profile ----
    profile: {
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true },
      phone: { type: String, default: "" },
      address: { type: String, default: "" },
    },

    // SCRUM-517: email on/off by category; defaults true so existing users keep getting mail
    emailPreferences: {
      reservations: { type: Boolean, default: true },
      promotions: { type: Boolean, default: true },
      communityNotices: { type: Boolean, default: true },
    },

    // ---- group: verified-lender request ----
    verification: {
      status: {
        type: String,
        enum: ["none", "pending", "accepted", "rejected", "retry"],
        default: "none",
      },
      note: { type: String }, // rejection reason from the admin
      submittedAt: { type: Date },
      reviewedBy: { type: String, ref: "User" }, // admin username
      reviewedAt: { type: Date },
      documents: [
        {
          type: { type: String, enum: ["id", "addressProof", "both"], required: true },
          file: { type: fileSchema, required: true },
          originalName: { type: String, required: true },
          storedName: { type: String, required: true }, // Cloudinary public id, needed to create signed links
          docType: { type: String, enum: ["application/pdf", "image/jpeg", "image/jpg", "image/png"], required: true },
          size: { type: Number, required: true },
          uploadedAt: { type: Date, default: Date.now },
          _id: false,
        },
      ],
    },

    // ---- group: membership ----
    membership: {
      tier: { type: String, ref: "MembershipTier", default: "Basic" },
      startDate: { type: Date, default: Date.now },
      renewalDate: { type: Date }, // when the membership renews or ends; set to startDate + 1 year if missing
    },

    // ---- group: loyalty points (members only) ----
    // a running total of the PointsTransaction rows, kept here so it is quick to read. Unlike wallet it can never go below 0
    loyalty: {
      points: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    },

    // ---- lists and links ----
    wishlist: [{ type: String, ref: "Item" }],
    borrow_list: [
      {
        item: { type: String, ref: "Item", required: true },
        startDate: { type: Date, required: true },
        endDate: { type: Date, required: true },
        deliveryAddress: { type: String, trim: true },
        _id: false,
      },
    ],
    referral_code: { type: String, unique: true, sparse: true },
    referredBy: { type: String, ref: "User" },
  },
  { timestamps: true }
);

// the admin lists users by verification status
userSchema.index({ "verification.status": 1 });

// use the username as the _id
userSchema.pre("validate", function () {
  if (!this._id) this._id = this.username;
});

// SCRUM-384: memberships last one year, so renew one year after the start date if no date was given
userSchema.pre("validate", function () {
  if (!this.membership.renewalDate && this.membership.startDate) {
    const renewal = new Date(this.membership.startDate);
    renewal.setUTCFullYear(renewal.getUTCFullYear() + 1);
    this.membership.renewalDate = renewal;
  }
});

// make a referral code if there is none
userSchema.pre("validate", function () {
  if (!this.referral_code && this.username) {
    const base = this.username.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 8);
    this.referral_code = `${base}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  }
});

// to never send the hash to the browser by accident
userSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.password;
    return ret;
  },
});

userSchema.searchIndex({
    name: 'user_name_search',
    definition: {
        mappings: {
            dynamic: false,
            fields: {
                profile: {
                    type: 'document',
                    fields: {
                        name: {
                            type: 'autocomplete',
                            tokenization: 'nGram',
                            minGrams: 2,
                            maxGrams: 15,
                            foldDiacritics: true
                        }
                    }
                }
            }
        }
    }
});

export const User = mongoose.model("User", userSchema);
