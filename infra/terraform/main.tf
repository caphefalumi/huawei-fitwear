# Data stores and queues the backend Worker binds to (apps/backend/wrangler.json).
# The Worker code, cron triggers, queue consumers and secrets stay with `wrangler deploy`.

resource "cloudflare_d1_database" "db" {
  for_each   = var.environments
  account_id = var.account_id
  name       = each.value.d1_name
}

resource "cloudflare_workers_kv_namespace" "kv" {
  for_each   = var.environments
  account_id = var.account_id
  title      = each.value.kv_title
}

resource "cloudflare_r2_bucket" "meal_images" {
  for_each   = var.environments
  account_id = var.account_id
  name       = each.value.r2_bucket
}

resource "cloudflare_queue" "email" {
  for_each   = var.environments
  account_id = var.account_id
  queue_name = each.value.email_queue
}

resource "cloudflare_queue" "email_dlq" {
  for_each   = var.environments
  account_id = var.account_id
  queue_name = each.value.email_dlq
}
