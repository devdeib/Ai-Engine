/**
 * Server-side signup validation for Company Onboarding V1.
 * Personal identity and company identity are validated separately.
 *
 * Industry is not collected at signup — ZEUS is a real-estate platform, so
 * new organizations always receive the canonical real_estate value server-side.
 * Sales-profile fields (offering / target customers) are configured later.
 */
import { z } from "zod";

export const SIGNUP_INDUSTRIES = [
  "real_estate",
  "property_development",
  "brokerage",
  "construction",
  "hospitality",
  "finance",
  "technology",
  "healthcare",
  "education",
  "retail",
  "other",
] as const;

export type SignupIndustry = (typeof SIGNUP_INDUSTRIES)[number];

/** Canonical industry for every new organization created via public signup. */
export const DEFAULT_SIGNUP_INDUSTRY = "real_estate" satisfies SignupIndustry;

export const SIGNUP_INDUSTRY_LABELS: Record<SignupIndustry, string> = {
  real_estate: "Real estate",
  property_development: "Property development",
  brokerage: "Brokerage",
  construction: "Construction",
  hospitality: "Hospitality",
  finance: "Finance",
  technology: "Technology",
  healthcare: "Healthcare",
  education: "Education",
  retail: "Retail",
  other: "Other",
};

const optionalTrimmed = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .transform((value) => (value === "" ? undefined : value))
    .optional();

export const signUpSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must be at most 100 characters"),
  companyName: z
    .string()
    .trim()
    .min(2, "Company name must be at least 2 characters")
    .max(255, "Company name must be at most 255 characters"),
  email: z.string().trim().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  country: z
    .string()
    .trim()
    .min(2, "Country is required")
    .max(100, "Country must be at most 100 characters"),
  city: optionalTrimmed(100, "City"),
  website: z
    .string()
    .trim()
    .max(2048, "Website must be at most 2048 characters")
    .transform((value) => (value === "" ? undefined : value))
    .refine(
      (value) => value === undefined || z.string().url().safeParse(value).success,
      "Website must be a valid URL"
    )
    .optional(),
  businessDescription: optionalTrimmed(2000, "Business description"),
});

export type SignUpInput = z.infer<typeof signUpSchema>;

export function toAuthSignupMetadata(input: SignUpInput): Record<string, string> {
  const metadata: Record<string, string> = {
    full_name: input.fullName,
    company_name: input.companyName,
    // Always set server-side — never trust a client-provided industry.
    industry: DEFAULT_SIGNUP_INDUSTRY,
    country: input.country,
  };

  if (input.city) metadata.city = input.city;
  if (input.website) metadata.website = input.website;
  if (input.businessDescription) {
    metadata.business_description = input.businessDescription;
  }

  return metadata;
}
