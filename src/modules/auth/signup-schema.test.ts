import { describe, expect, it } from "vitest";
import {
  signUpSchema,
  toAuthSignupMetadata,
} from "@/modules/auth/signup-schema";

const valid = {
  fullName: "Jane Doe",
  companyName: "Marina Homes",
  email: "jane@marina.example",
  password: "long-enough-password",
  industry: "real_estate" as const,
  country: "United Arab Emirates",
  city: "",
  website: "",
  businessDescription: "",
  offeringSummary: "",
  targetCustomers: "",
};

describe("signUpSchema", () => {
  it("accepts a complete valid signup", () => {
    const parsed = signUpSchema.safeParse({
      ...valid,
      city: "Dubai",
      website: "https://marina.example",
      businessDescription: "Waterfront sales",
      offeringSummary: "Apartments",
      targetCustomers: "Investors",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.companyName).toBe("Marina Homes");
      expect(parsed.data.fullName).toBe("Jane Doe");
      expect(parsed.data.city).toBe("Dubai");
    }
  });

  it("accepts optional fields omitted", () => {
    const parsed = signUpSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.city).toBeUndefined();
      expect(parsed.data.website).toBeUndefined();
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

  it("rejects an invalid industry", () => {
    const parsed = signUpSchema.safeParse({
      ...valid,
      industry: "spaceships",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("toAuthSignupMetadata", () => {
  it("maps personal and company fields independently", () => {
    const parsed = signUpSchema.parse({
      ...valid,
      city: "Dubai",
      website: "https://marina.example",
      offeringSummary: "Villas",
      targetCustomers: "Families",
    });
    expect(toAuthSignupMetadata(parsed)).toEqual({
      full_name: "Jane Doe",
      company_name: "Marina Homes",
      industry: "real_estate",
      country: "United Arab Emirates",
      city: "Dubai",
      website: "https://marina.example",
      offering_summary: "Villas",
      target_customers: "Families",
    });
  });
});
