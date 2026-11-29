scoutsuite_results =
{
 "account_id": "123456789012",
 "provider_code": "aws",
 "provider_name": "Amazon Web Services",
 "last_run": {
  "time": "2026-11-29 17:55:16+0000",
  "version": "sample"
 },
 "services": {
  "iam": {
   "findings": {
    "lab-password-too-short": {
     "checked_items": 1,
     "dashboard_name": "Password policy",
     "description": "Password minimum length is short",
     "display_path": "iam.password_policy.MinimumPasswordLength",
     "flagged_items": 1,
     "id_suffix": "MinimumPasswordLength",
     "items": [
      "iam.password_policy.MinimumPasswordLength"
     ],
     "level": "danger",
     "path": "iam.password_policy.MinimumPasswordLength",
     "rationale": "Short passwords are easier to guess.",
     "remediation": "Require a longer minimum length.",
     "service": "IAM"
    },
    "lab-password-never-expires": {
     "checked_items": 1,
     "dashboard_name": "Password policy",
     "description": "Passwords never expire",
     "display_path": "iam.password_policy.MaxPasswordAge",
     "flagged_items": 1,
     "id_suffix": "MaxPasswordAge",
     "items": [
      "iam.password_policy.MaxPasswordAge"
     ],
     "level": "warning",
     "path": "iam.password_policy.MaxPasswordAge",
     "rationale": "A leaked password stays useful for a long time.",
     "remediation": "Set an expiry period.",
     "service": "IAM"
    }
   }
  },
  "s3": {
   "findings": {
    "lab-bucket-anonymous-read": {
     "checked_items": 2,
     "dashboard_name": "Bucket access",
     "description": "Bucket readable by anyone",
     "display_path": "s3.buckets.id",
     "flagged_items": 1,
     "id_suffix": "id",
     "items": [
      "s3.buckets.shoplab-public-uploads"
     ],
     "level": "danger",
     "path": "s3.buckets.id",
     "rationale": "Anyone on the internet can read what the bucket holds.",
     "remediation": "Block public access.",
     "service": "S3"
    },
    "lab-bucket-versioning-off": {
     "checked_items": 2,
     "dashboard_name": "Bucket settings",
     "description": "Bucket keeps no older versions",
     "display_path": "s3.buckets.id.versioning",
     "flagged_items": 0,
     "id_suffix": "versioning",
     "items": [],
     "level": "warning",
     "path": "s3.buckets.id.versioning",
     "rationale": "Deleted or overwritten files cannot be brought back.",
     "remediation": "Turn on versioning.",
     "service": "S3"
    }
   }
  }
 }
}
