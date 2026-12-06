# State lives in R2 (S3-compatible). The bucket is created outside Terraform, since it must exist first:
#   bunx wrangler r2 bucket create fitwear-terraform-state
# Credentials: set AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY to an R2 API token's key pair.
terraform {
  backend "s3" {
    bucket = "fitwear-terraform-state"
    key    = "cloudflare/terraform.tfstate"
    region = "auto"

    endpoints = {
      s3 = "https://cf5f13bd5550ea98e75fea6f3ddd321b.r2.cloudflarestorage.com"
    }

    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
    use_path_style              = true
  }
}
