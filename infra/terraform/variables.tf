variable "account_id" {
  description = "Cloudflare account ID that owns the stack."
  type        = string
}

variable "environments" {
  description = "Per-environment resource names. Keep these in step with apps/backend/wrangler.json."
  type = map(object({
    d1_name     = string
    kv_title    = string
    r2_bucket   = string
    email_queue = string
    email_dlq   = string
  }))

  default = {
    production = {
      d1_name     = "fitwear-d1"
      kv_title    = "fitwear-kv"
      r2_bucket   = "fitwear-meal-images"
      email_queue = "fitwear-email"
      email_dlq   = "fitwear-email-dlq"
    }
    staging = {
      d1_name     = "fitwear-d1-staging"
      kv_title    = "fitwear-backend-staging-fitwear-kv"
      r2_bucket   = "fitwear-meal-images-staging"
      email_queue = "fitwear-email-staging"
      email_dlq   = "fitwear-email-staging-dlq"
    }
  }
}

variable "cloudflare_api_token" {
  description = "API token with D1, KV, R2 and Queues edit permissions. Set it in terraform.tfvars (git-ignored)."
  type        = string
  sensitive   = true
}
