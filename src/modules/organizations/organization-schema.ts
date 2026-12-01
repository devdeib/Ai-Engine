/**
 * Zod schemas for organization company metadata updates.
 * organization_id is never accepted from the client body.
 */
import { z } from "zod";
import { SIGNUP_INDUSTRIES } from "@/modules/auth/signup-schema";

export const ORGANIZATION_NAME_MAX = 255;
export const ORGANIZATION_INDUSTRY_MAX = 100;
export const ORGANIZATION_COUNTRY_MAX = 100;
export const ORGANIZATION_CITY_MAX = 100;
export const ORGANIZATION_WEBSITE_MAX = 2048;
export const ORGANIZATION_DESCRIPTION_MAX = 2000;

const optionalNullableText = (max: number, label: string) =>
  z
    .union([
      z
        .string()
        .trim()
        .max(max, `${label} must be ${max} characters or fewer`)
        .transform((value) => (value === "" ? null : value)),
      z.null(),
    ])
    .optional();

export const updateOrganizationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Company name must be at least 2 characters")
    .max(ORGANIZATION_NAME_MAX, "Company name is too long")
    .optional(),
  industry: z
    .union([
      z.enum(SIGNUP_INDUSTRIES),
      z
        .string()
        .trim()
        .min(2)
        .max(ORGANIZATION_INDUSTRY_MAX)
        .transform((value) => (value === "" ? null : value)),
      z.null(),
    ])
    .optional(),
  country: optionalNullableText(ORGANIZATION_COUNTRY_MAX, "Country"),
  city: optionalNullableText(ORGANIZATION_CITY_MAX, "City"),
  website: z
    .union([
      z
        .string()
        .trim()
        .max(ORGANIZATION_WEBSITE_MAX, "Website is too long")
        .transform((value) => (value === "" ? null : value))
        .refine(
          (value) =>
            value === null || z.string().url().safeParse(value).success,
          "Website must be a valid URL"
        ),
      z.null(),
    ])
    .optional(),
  description: optionalNullableText(
    ORGANIZATION_DESCRIPTION_MAX,
    "Description"
  ),
});

export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;
