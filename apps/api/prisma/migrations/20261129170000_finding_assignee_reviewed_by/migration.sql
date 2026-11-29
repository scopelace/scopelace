-- Findings and defects can be assigned to a team member; an endpoint review keeps who set it.
ALTER TABLE "Hypothesis" ADD COLUMN "assignee" TEXT;
ALTER TABLE "Hypothesis" ADD COLUMN "assignedAt" DATETIME;
ALTER TABLE "EndpointReview" ADD COLUMN "reviewedBy" TEXT;
