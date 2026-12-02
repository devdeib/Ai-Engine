import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNUP_INDUSTRY,
  signUpSchema,
  toAuthSignupMetadata,
} from "@/modules/auth/signup-schema";

const valid = {
  fullName: "Jane Doe",
  companyName: "Marina Homes",
  email: "jane@marina.example",
  password: "long-enough-password",
  country: "United Arab Emirates",
  city: "",
  website: "",
  businessDescription: "",
};

describe("signUpSchema", () => {
  it("accepts a complete valid signup without industry or sales-profile fields", () => {
    const parsed = signUpSchema.safeParse({
      ...valid,
      city: "Dubai",
      website: "https://marina.example",
      businessDescription: "Waterfront sales",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.companyName).toBe("Marina Homes");
      expect(parsed.data.fullName).toBe("Jane Doe");
      expect(parsed.data.city).toBe("Dubai");
      expect(parsed.data).not.toHaveProperty("industry");
      expect(parsed.data).not.toHaveProperty("offeringSummary");
      expect(parsed.data).not.toHaveProperty("targetCustomers");
    }
  });

  it("accepts optional fields omitted", () => {
    const parsed = signUpSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.city).toBeUndefined();
      expect(parsed.data.website).toBeUndefined();
      expect(parsed.data.businessDescription).toBeUndefined();
    }
  });

  it("rejects a missing company name", () => {
    const parsed = signUpSchema.safeParse({ ...valid, companyName: "A" });
    expect(parsed.success).toBe(false);
  });

  it("rejects a missing full name", () => {
    const parsed = signUpSchema.safeParse({ ...valid, fullName: "J" });
    expect(parsed.success).toBe(false);
  });

  it("rejects an invalid email", () => {
    const parsed = signUpSchema.safeParse({ ...valid, email: "not-an-email" });
    expect(parsed.success).toBe(false);
  });

  it("rejects an invalid website", () => {
    const parsed = signUpSchema.safeParse({
      ...valid,
      website: "not-a-url",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an invalid country", () => {
    const parsed = signUpSchema.safeParse({ ...valid, country: "U" });
    expect(parsed.success).toBe(false);
  });

  it("ignores client-supplied industry in the validated payload shape", () => {
    const parsed = signUpSchema.safeParse({
      ...valid,
      industry: "finance",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).not.toHaveProperty("industry");
    }
  });
});

describe("toAuthSignupMetadata", () => {
  it("maps personal and company fields and forces real_estate industry", () => {
    const parsed = signUpSchema.parse({
      ...valid,
      city: "Dubai",
      website: "https://marina.example",
      businessDescription: "Waterfront sales",
    });
    expect(DEFAULT_SIGNUP_INDUSTRY).toBe("real_estate");
    expect(toAuthSignupMetadata(parsed)).toEqual({
      full_name: "Jane Doe",
      company_name: "Marina Homes",
      industry: "real_estate",
      country: "United Arab Emirates",
      city: "Dubai",
      website: "https://marina.example",
      business_description: "Waterfront sales",
    });
  });

  it("does not invent offering_summary or target_customers", () => {
    const parsed = signUpSchema.parse(valid);
    const metadata = toAuthSignupMetadata(parsed);
    expect(metadata).not.toHaveProperty("offering_summary");
    expect(metadata).not.toHaveProperty("target_customers");
    expect(metadata.industry).toBe("real_estate");
  });
});
