import { z } from "zod";

/** A reviewer's decision. Recording it is a synthetic outcome only; no banking action follows. */
export const ReviewActionSchema = z.enum(["approve", "reject", "request_more_information"]);

/** There is no authentication in this prototype: `reviewerId` is a free-text synthetic identifier, not a verified identity. */
export const SubmitReviewRequestSchema = z.object({
  action: ReviewActionSchema,
  comments: z.string().trim().max(2000).optional(),
  reviewerId: z.string().trim().min(1).max(100),
});

/** The single human decision recorded for an execution, as stored in `approval_events`. */
export const ApprovalEventSchema = z.object({
  id: z.uuid(),
  executionId: z.uuid(),
  reviewerId: z.string().min(1),
  action: ReviewActionSchema,
  comments: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export type ReviewAction = z.infer<typeof ReviewActionSchema>;
export type SubmitReviewRequest = z.infer<typeof SubmitReviewRequestSchema>;
export type ApprovalEvent = z.infer<typeof ApprovalEventSchema>;
