output "d1_database_ids" {
  value = { for env, r in cloudflare_d1_database.db : env => r.id }
}

output "kv_namespace_ids" {
  value = { for env, r in cloudflare_workers_kv_namespace.kv : env => r.id }
}
